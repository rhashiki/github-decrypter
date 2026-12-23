import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import type { ScopeLockRecord } from '@github-decrypter/scope/lock';
import {
  TOOL_RUNTIME_SCHEMA,
  type ToolDescriptor,
  type ToolExecutionContext,
  type ToolRegistration,
  type ToolValue,
} from '@github-decrypter/tools';
import { asWorkspaceId } from '@github-decrypter/workspace';
import type { WorkspaceManager } from './workspace-manager.js';

export const TERMINAL_BUILD = 75 as const;
export const TERMINAL_EXECUTION_SCHEMA = 'gd-terminal-execution/1' as const;
export const TERMINAL_TOOL_ID = 'tool:terminal.execute' as const;
export const TERMINAL_MAX_ARGS = 64;
export const TERMINAL_MAX_ARGUMENT_CHARS = 4_096;
export const TERMINAL_MAX_OUTPUT_BYTES = 128 * 1_024;
export const TERMINAL_DEFAULT_TIMEOUT_MS = 30_000;
export const TERMINAL_MAX_TIMEOUT_MS = 120_000;

const EXECUTABLE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const DENIED_EXECUTABLES = new Set([
  'bash','cmd','cscript','doas','env','fish','ksh','powershell','pwsh','sh','sudo','su','wscript','zsh',
]);
const ENV_ALLOWLIST = [
  'LANG','LC_ALL','LC_CTYPE','PATH','PATHEXT','SystemRoot','TEMP','TMP','TMPDIR','WINDIR',
] as const;

export interface TerminalProcessInput {
  readonly executable: string;
  readonly args?: readonly string[];
  readonly timeoutMs?: number;
}

export interface TerminalProcessResult {
  readonly schema: typeof TERMINAL_EXECUTION_SCHEMA;
  readonly build: typeof TERMINAL_BUILD;
  readonly executable: string;
  readonly args: readonly string[];
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly outputTruncated: boolean;
  readonly shellExecution: false;
  readonly stdin: false;
  readonly workspaceWorkingDirectory: true;
  readonly inheritedSecrets: false;
  readonly filesystemConfinement: false;
  readonly networkConfinement: false;
  readonly processTreeConfinement: false;
}

function validateExecutable(value: unknown): string {
  if (typeof value !== 'string' || !EXECUTABLE.test(value) || value.includes('/') || value.includes('\\')) {
    throw new TypeError('Terminal executable must be a bounded command name without a path.');
  }
  const lower = value.toLowerCase();
  if (DENIED_EXECUTABLES.has(lower) || /\.(?:bat|cmd|ps1|sh)$/i.test(lower)) {
    throw new TypeError('Terminal does not launch shell or script-wrapper executables.');
  }
  return value;
}

function validateArgs(value: unknown): readonly string[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > TERMINAL_MAX_ARGS) {
    throw new RangeError('Terminal accepts at most 64 arguments.');
  }
  return Object.freeze(value.map((entry) => {
    if (typeof entry !== 'string' || entry.length > TERMINAL_MAX_ARGUMENT_CHARS || /[\u0000\r\n]/.test(entry)) {
      throw new TypeError('Terminal arguments must be bounded single-line strings.');
    }
    return entry;
  }));
}

function validateTimeout(value: unknown): number {
  if (value === undefined) return TERMINAL_DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(value) || (value as number) < 100 || (value as number) > TERMINAL_MAX_TIMEOUT_MS) {
    throw new RangeError('Terminal timeout must be an integer between 100 and 120000 milliseconds.');
  }
  return value as number;
}

function sanitizedEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.create(null) as NodeJS.ProcessEnv;
  for (const key of ENV_ALLOWLIST) {
    const value = process.env[key];
    if (typeof value === 'string') env[key] = value;
  }
  env.NO_COLOR = '1';
  return env;
}

function appendBounded(chunks: Buffer[], chunk: Buffer | string, state: { bytes: number }): boolean {
  const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  const remaining = TERMINAL_MAX_OUTPUT_BYTES - state.bytes;
  if (remaining <= 0) return false;
  if (buffer.byteLength <= remaining) {
    chunks.push(buffer);
    state.bytes += buffer.byteLength;
    return true;
  }
  chunks.push(buffer.subarray(0, remaining));
  state.bytes += remaining;
  return false;
}

export async function runTerminalProcess(cwd: string, input: TerminalProcessInput): Promise<TerminalProcessResult> {
  if (typeof cwd !== 'string' || !cwd) throw new TypeError('Terminal requires a canonical workspace directory.');
  const executable = validateExecutable(input?.executable);
  const args = validateArgs(input?.args);
  const timeoutMs = validateTimeout(input?.timeoutMs);
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const stdoutState = { bytes: 0 };
  const stderrState = { bytes: 0 };
  let timedOut = false;
  let outputTruncated = false;

  return await new Promise<TerminalProcessResult>((resolve, reject) => {
    const child = spawn(executable, [...args], {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: sanitizedEnvironment(),
    });
    let settled = false;
    const stop = (): void => {
      if (!child.killed) child.kill();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk: Buffer | string) => {
      if (!appendBounded(stdout, chunk, stdoutState)) {
        outputTruncated = true;
        stop();
      }
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (!appendBounded(stderr, chunk, stderrState)) {
        outputTruncated = true;
        stop();
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(new Error('Terminal executable failed to start.', { cause: error }));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve(Object.freeze({
        schema: TERMINAL_EXECUTION_SCHEMA,
        build: TERMINAL_BUILD,
        executable,
        args,
        exitCode: code,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        timedOut,
        outputTruncated,
        shellExecution: false,
        stdin: false,
        workspaceWorkingDirectory: true,
        inheritedSecrets: false,
        filesystemConfinement: false,
        networkConfinement: false,
        processTreeConfinement: false,
      }));
    });
  });
}

function inputFromToolValue(value: ToolValue): TerminalProcessInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Terminal input must be an object.');
  }
  const row = value as Record<string, ToolValue>;
  if (Object.keys(row).some((key) => !['executable','args','timeoutMs'].includes(key))) {
    throw new TypeError('Terminal input contains unknown fields.');
  }
  return {
    executable: row.executable as string,
    ...(row.args !== undefined ? { args: row.args as readonly string[] } : {}),
    ...(row.timeoutMs !== undefined ? { timeoutMs: row.timeoutMs as number } : {}),
  };
}

export interface TerminalLocalOptions {
  readonly workspaces: Pick<WorkspaceManager, 'get'>;
}

export function createTerminalToolRegistrations(
  options: TerminalLocalOptions,
  scopeLock: ScopeLockRecord,
): readonly ToolRegistration[] {
  if (!options?.workspaces || !scopeLock || scopeLock.schema !== 'gd-scope-lock/1' || scopeLock.status !== 'locked'
    || scopeLock.lockDigest?.algorithm !== 'sha256' || !/^[0-9a-f]{64}$/.test(scopeLock.lockDigest.hex)
    || !scopeLock.workspaceId || !scopeLock.sourceOrchestrationId
    || scopeLock.sourceOrchestrationDigest?.algorithm !== 'sha256'
    || !/^[0-9a-f]{64}$/.test(scopeLock.sourceOrchestrationDigest.hex)) {
    throw new TypeError('Terminal requires canonical workspace and locked Scope Lock context.');
  }
  const descriptor: ToolDescriptor = Object.freeze({
    id: TERMINAL_TOOL_ID,
    label: 'Execute a bounded direct process in the registered workspace',
    requiredCapabilities: Object.freeze([
      'READ','WRITE','EXECUTE','NETWORK','DATABASE_WRITE','GIT_WRITE','DESTRUCTIVE','SECRETS',
    ] as const),
    mutating: true,
  });
  return Object.freeze([Object.freeze({
    descriptor,
    handler: async (context: ToolExecutionContext, raw: ToolValue): Promise<ToolValue> => {
      if (context.schema !== TOOL_RUNTIME_SCHEMA || context.tool.id !== descriptor.id
        || !['READ','WRITE','EXECUTE','NETWORK','DATABASE_WRITE','GIT_WRITE','DESTRUCTIVE','SECRETS']
          .every((capability) => context.verifiedCapabilities.includes(capability))
        || !context.mutationAuthorized || context.mutationAccess !== 'execute'
        || context.scopeLock !== true || !context.scopeCandidateId) {
        throw new Error('Terminal requires a verified Tool Runtime execute invocation.');
      }
      if (context.sourceScopeLockId !== scopeLock.id
        || context.sourceScopeLockDigest !== scopeLock.lockDigest.hex
        || context.workspaceId !== scopeLock.workspaceId
        || context.sourceOrchestrationId !== scopeLock.sourceOrchestrationId
        || context.sourceOrchestrationDigest !== scopeLock.sourceOrchestrationDigest.hex) {
        throw new Error('Terminal invocation must match the active workspace, orchestration and Scope Lock digests.');
      }
      const workspaceId = asWorkspaceId(context.workspaceId);
      const workspace = options.workspaces.get(workspaceId);
      if (!workspace) throw new Error('Terminal workspace is not registered.');
      const canonicalRoot = realpathSync(workspace.rootPath);
      if (canonicalRoot !== workspace.rootPath) throw new Error('Workspace root canonical identity has changed.');
      const result = await runTerminalProcess(workspace.rootPath, inputFromToolValue(raw));
      return JSON.parse(JSON.stringify({
        ...result,
        workspaceId: context.workspaceId,
        orchestrationId: context.sourceOrchestrationId,
        invocationId: context.invocationId,
        scopeLockId: context.sourceScopeLockId,
        scopeCandidateId: context.scopeCandidateId,
        fullProcessCapabilitiesVerified: true,
      })) as ToolValue;
    },
  })]);
}

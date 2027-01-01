import type { ScopeLockRecord } from '@github-decrypter/scope/lock';
import {
  TOOL_RUNTIME_SCHEMA,
  type ToolDescriptor,
  type ToolExecutionContext,
  type ToolRegistration,
  type ToolValue,
} from '@github-decrypter/tools';
import { asWorkspaceId } from '@github-decrypter/workspace';
import type { GitRuntime } from './git-runtime.js';

export const GIT_PANEL_BUILD = 76 as const;
export const GIT_PANEL_SCHEMA = 'gd-git-panel-query/1' as const;
export const GIT_PANEL_TOOL_ID = 'tool:git-panel.query' as const;
export const GIT_PANEL_MAX_PATHS = 32;
export const GIT_PANEL_MAX_PATH_CHARS = 2_048;
export const GIT_PANEL_MAX_LOG_ENTRIES = 100;

type GitPanelInput =
  | { readonly kind: 'status' }
  | { readonly kind: 'diff'; readonly staged?: boolean; readonly paths?: readonly string[] }
  | { readonly kind: 'log'; readonly maxCount?: number }
  | { readonly kind: 'branches' };

function objectInput(value: ToolValue): Record<string, ToolValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Git Panel input must be an object.');
  }
  return value as Record<string, ToolValue>;
}

function pathsInput(value: ToolValue | undefined): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > GIT_PANEL_MAX_PATHS) {
    throw new RangeError('Git Panel diff accepts at most 32 paths.');
  }
  return Object.freeze(value.map((entry) => {
    if (typeof entry !== 'string' || !entry || entry.length > GIT_PANEL_MAX_PATH_CHARS || /[\u0000\r\n]/.test(entry)) {
      throw new TypeError('Git Panel paths must be bounded single-line strings.');
    }
    return entry;
  }));
}

function parseInput(value: ToolValue): GitPanelInput {
  const row = objectInput(value);
  if (typeof row.kind !== 'string' || !['status','diff','log','branches'].includes(row.kind)) {
    throw new TypeError('Git Panel query kind is invalid.');
  }
  if (row.kind === 'status' || row.kind === 'branches') {
    if (Object.keys(row).some((key) => key !== 'kind')) throw new TypeError('Git Panel query contains unknown fields.');
    return { kind: row.kind };
  }
  if (row.kind === 'diff') {
    if (Object.keys(row).some((key) => !['kind','staged','paths'].includes(key))
      || row.staged !== undefined && typeof row.staged !== 'boolean') {
      throw new TypeError('Git Panel diff query fields are invalid.');
    }
    return {
      kind: 'diff',
      ...(typeof row.staged === 'boolean' ? { staged: row.staged } : {}),
      ...(row.paths !== undefined ? { paths: pathsInput(row.paths) } : {}),
    };
  }
  if (Object.keys(row).some((key) => !['kind','maxCount'].includes(key))
    || row.maxCount !== undefined && (!Number.isInteger(row.maxCount) || (row.maxCount as number) < 1 || (row.maxCount as number) > GIT_PANEL_MAX_LOG_ENTRIES)) {
    throw new RangeError('Git Panel log maxCount must be an integer between 1 and 100.');
  }
  return { kind: 'log', ...(typeof row.maxCount === 'number' ? { maxCount: row.maxCount } : {}) };
}

export interface GitPanelLocalOptions {
  readonly git: Pick<GitRuntime, 'statusSnapshot' | 'diff' | 'log' | 'branches'>;
}

export function createGitPanelToolRegistrations(
  options: GitPanelLocalOptions,
  scopeLock: ScopeLockRecord,
): readonly ToolRegistration[] {
  if (!options?.git || !scopeLock || scopeLock.schema !== 'gd-scope-lock/1' || scopeLock.status !== 'locked'
    || scopeLock.lockDigest?.algorithm !== 'sha256' || !/^[0-9a-f]{64}$/.test(scopeLock.lockDigest.hex)
    || !scopeLock.workspaceId || !scopeLock.sourceOrchestrationId
    || scopeLock.sourceOrchestrationDigest?.algorithm !== 'sha256'
    || !/^[0-9a-f]{64}$/.test(scopeLock.sourceOrchestrationDigest.hex)) {
    throw new TypeError('Git Panel requires canonical workspace and locked Scope Lock context.');
  }
  const descriptor: ToolDescriptor = Object.freeze({
    id: GIT_PANEL_TOOL_ID,
    label: 'Read bounded Git status, diff, log and branch facts from the registered workspace',
    requiredCapabilities: Object.freeze(['READ'] as const),
    mutating: false,
  });
  return Object.freeze([Object.freeze({
    descriptor,
    handler: async (context: ToolExecutionContext, raw: ToolValue): Promise<ToolValue> => {
      if (context.schema !== TOOL_RUNTIME_SCHEMA || context.tool.id !== descriptor.id
        || !context.verifiedCapabilities.includes('READ') || context.mutationAuthorized
        || context.scopeLock !== true) {
        throw new Error('Git Panel requires a verified Tool Runtime READ invocation.');
      }
      if (context.sourceScopeLockId !== scopeLock.id
        || context.sourceScopeLockDigest !== scopeLock.lockDigest.hex
        || context.workspaceId !== scopeLock.workspaceId
        || context.sourceOrchestrationId !== scopeLock.sourceOrchestrationId
        || context.sourceOrchestrationDigest !== scopeLock.sourceOrchestrationDigest.hex) {
        throw new Error('Git Panel invocation must match the active workspace, orchestration and Scope Lock digests.');
      }
      const input = parseInput(raw);
      const workspaceId = asWorkspaceId(context.workspaceId);
      const data = input.kind === 'status'
        ? await options.git.statusSnapshot(workspaceId)
        : input.kind === 'diff'
          ? await options.git.diff(workspaceId, { staged: input.staged, paths: input.paths })
          : input.kind === 'log'
            ? await options.git.log(workspaceId, input.maxCount ?? 50)
            : await options.git.branches(workspaceId);
      return JSON.parse(JSON.stringify({
        schema: GIT_PANEL_SCHEMA,
        build: GIT_PANEL_BUILD,
        kind: input.kind,
        workspaceId: context.workspaceId,
        orchestrationId: context.sourceOrchestrationId,
        invocationId: context.invocationId,
        scopeLockId: context.sourceScopeLockId,
        data,
        readCapabilityVerified: true,
        mutationAuthority: false,
        networkAuthority: false,
        secondGitRuntime: false,
      })) as ToolValue;
    },
  })]);
}

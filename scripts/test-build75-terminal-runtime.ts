import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOL_RUNTIME_SCHEMA, type ToolExecutionContext } from '../packages/tools/src/index.js';
import type { ScopeLockRecord } from '../packages/scope/src/lock.js';
import {
  createTerminalToolRegistrations,
  runTerminalProcess,
  TERMINAL_EXECUTION_SCHEMA,
  TERMINAL_MAX_OUTPUT_BYTES,
  TERMINAL_TOOL_ID,
  type TerminalLocalOptions,
} from '../apps/local/src/terminal-runtime.js';

const root = mkdtempSync(join(tmpdir(), 'gd-terminal-75-'));
const previousSecret = process.env.VORTEX_TERMINAL_TEST_SECRET;
process.env.VORTEX_TERMINAL_TEST_SECRET = 'must-not-leak';
try {
  const basic = await runTerminalProcess(root, {
    executable: 'node',
    args: ['-e', "process.stdout.write('ok')"],
    timeoutMs: 5_000,
  });
  assert.equal(basic.schema, TERMINAL_EXECUTION_SCHEMA);
  assert.equal(basic.build, 75);
  assert.equal(basic.exitCode, 0);
  assert.equal(basic.stdout, 'ok');
  assert.equal(basic.stderr, '');
  assert.equal(basic.shellExecution, false);
  assert.equal(basic.stdin, false);
  assert.equal(basic.workspaceWorkingDirectory, true);
  assert.equal(basic.inheritedSecrets, false);
  assert.equal(basic.filesystemConfinement, false);
  assert.equal(basic.networkConfinement, false);
  assert.equal(basic.processTreeConfinement, false);

  const cwd = await runTerminalProcess(root, {
    executable: 'node',
    args: ['-e', 'process.stdout.write(process.cwd())'],
    timeoutMs: 5_000,
  });
  assert.equal(cwd.stdout, root);

  const secretProbe = await runTerminalProcess(root, {
    executable: 'node',
    args: ['-e', "process.stdout.write(String(process.env.VORTEX_TERMINAL_TEST_SECRET||''))"],
    timeoutMs: 5_000,
  });
  assert.equal(secretProbe.stdout, '');

  await assert.rejects(
    () => runTerminalProcess(root, { executable: 'bash', args: ['-c', 'echo nope'] }),
    /shell or script-wrapper/,
  );
  await assert.rejects(
    () => runTerminalProcess(root, { executable: '/bin/sh', args: [] }),
    /command name/,
  );
  await assert.rejects(
    () => runTerminalProcess(root, { executable: 'task.cmd', args: [] }),
    /shell or script-wrapper/,
  );
  await assert.rejects(
    () => runTerminalProcess(root, { executable: 'node', args: ['line1\nline2'] }),
    /single-line/,
  );

  const timed = await runTerminalProcess(root, {
    executable: 'node',
    args: ['-e', 'setTimeout(()=>{},1000)'],
    timeoutMs: 100,
  });
  assert.equal(timed.timedOut, true);

  const huge = await runTerminalProcess(root, {
    executable: 'node',
    args: ['-e', `process.stdout.write('x'.repeat(${TERMINAL_MAX_OUTPUT_BYTES + 4_096}))`],
    timeoutMs: 5_000,
  });
  assert.equal(huge.outputTruncated, true);
  assert.equal(Buffer.byteLength(huge.stdout), TERMINAL_MAX_OUTPUT_BYTES);

  const workspaceId = 'gd_ws_11111111-1111-1111-1111-111111111111';
  const lockDigest = 'a'.repeat(64);
  const orchestrationDigest = 'b'.repeat(64);
  const lock = {
    schema: 'gd-scope-lock/1',
    id: 'scope-lock-75',
    status: 'locked',
    workspaceId,
    sourceOrchestrationId: 'orchestrator-75',
    sourceOrchestrationDigest: { algorithm: 'sha256', hex: orchestrationDigest },
    lockDigest: { algorithm: 'sha256', hex: lockDigest },
  } as unknown as ScopeLockRecord;
  const workspaces = {
    get: () => ({ rootPath: root }),
  } as unknown as TerminalLocalOptions['workspaces'];
  const registration = createTerminalToolRegistrations({ workspaces }, lock)[0]!;
  assert.equal(registration.descriptor.id, TERMINAL_TOOL_ID);
  assert.match(registration.descriptor.id, /^tool:[a-z0-9]+(?:[._-][a-z0-9]+)*$/);
  assert.equal(registration.descriptor.mutating, true);
  assert.deepEqual(registration.descriptor.requiredCapabilities, [
    'READ','WRITE','EXECUTE','NETWORK','DATABASE_WRITE','GIT_WRITE','DESTRUCTIVE','SECRETS',
  ]);

  const context = {
    schema: TOOL_RUNTIME_SCHEMA,
    invocationId: 'invoke-75',
    workspaceId,
    sourceOrchestrationId: 'orchestrator-75',
    sourceOrchestrationDigest: orchestrationDigest,
    sourceScopeLockId: 'scope-lock-75',
    sourceScopeLockDigest: lockDigest,
    scopeCandidateId: 'scope-candidate-0001',
    mutationAccess: 'execute',
    tool: registration.descriptor,
    verifiedCapabilities: registration.descriptor.requiredCapabilities,
    mutationAuthorized: true,
    scopeLockRequired: true,
    scopeLock: true,
  } as unknown as ToolExecutionContext;
  const invoked = await registration.handler(context, {
    executable: 'node',
    args: ['-e', "process.stdout.write('runtime-ok')"],
    timeoutMs: 5_000,
  });
  assert.equal((invoked as Record<string, unknown>).fullProcessCapabilitiesVerified, true);
  assert.equal((invoked as Record<string, unknown>).stdout, 'runtime-ok');
  assert.equal((invoked as Record<string, unknown>).scopeCandidateId, 'scope-candidate-0001');

  const missingSecrets = registration.descriptor.requiredCapabilities.filter((capability) => capability !== 'SECRETS');
  await assert.rejects(() => registration.handler(
    { ...context, verifiedCapabilities: missingSecrets } as ToolExecutionContext,
    { executable: 'node', args: ['--version'] },
  ));
  await assert.rejects(() => registration.handler(
    { ...context, mutationAuthorized: false } as ToolExecutionContext,
    { executable: 'node', args: ['--version'] },
  ));
  await assert.rejects(() => registration.handler(
    { ...context, mutationAccess: 'write' } as ToolExecutionContext,
    { executable: 'node', args: ['--version'] },
  ));
  await assert.rejects(() => registration.handler(
    { ...context, sourceScopeLockDigest: '0'.repeat(64) } as ToolExecutionContext,
    { executable: 'node', args: ['--version'] },
  ));
  await assert.rejects(() => registration.handler(
    { ...context, workspaceId: 'gd_ws_22222222-2222-2222-2222-222222222222' } as ToolExecutionContext,
    { executable: 'node', args: ['--version'] },
  ));

  console.log(JSON.stringify({
    ok: true,
    build: 75,
    directProcess: true,
    shellExecution: false,
    inheritedSecrets: false,
    fullProcessCapabilities: true,
  }));
} finally {
  if (previousSecret === undefined) delete process.env.VORTEX_TERMINAL_TEST_SECRET;
  else process.env.VORTEX_TERMINAL_TEST_SECRET = previousSecret;
  rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { TOOL_RUNTIME_SCHEMA, type ToolExecutionContext } from '../packages/tools/src/index.js';
import type { ScopeLockRecord } from '../packages/scope/src/lock.js';
import {
  createGitPanelToolRegistrations,
  GIT_PANEL_TOOL_ID,
  type GitPanelLocalOptions,
} from '../apps/local/src/git-panel-runtime.js';

const calls: unknown[][] = [];
const git = {
  statusSnapshot: async (workspaceId: unknown) => {
    calls.push(['status', workspaceId]);
    return { schema: 'gd-git-runtime/1', repository: true, branch: 'main' };
  },
  diff: async (workspaceId: unknown, options: unknown) => {
    calls.push(['diff', workspaceId, options]);
    return { schema: 'gd-git-runtime/1', operation: 'diff', text: '-old\n+new' };
  },
  log: async (workspaceId: unknown, maxCount: number) => {
    calls.push(['log', workspaceId, maxCount]);
    return { schema: 'gd-git-runtime/1', entries: [{ hash: 'abc' }] };
  },
  branches: async (workspaceId: unknown) => {
    calls.push(['branches', workspaceId]);
    return { schema: 'gd-git-runtime/1', branches: [{ name: 'main' }] };
  },
} as unknown as GitPanelLocalOptions['git'];

const workspaceId = 'gd_ws_11111111-1111-1111-1111-111111111111';
const lockDigest = 'a'.repeat(64);
const orchestrationDigest = 'b'.repeat(64);
const lock = {
  schema: 'gd-scope-lock/1',
  id: 'scope-lock-76',
  status: 'locked',
  workspaceId,
  sourceOrchestrationId: 'orchestrator-76',
  sourceOrchestrationDigest: { algorithm: 'sha256', hex: orchestrationDigest },
  lockDigest: { algorithm: 'sha256', hex: lockDigest },
} as unknown as ScopeLockRecord;
const registration = createGitPanelToolRegistrations({ git }, lock)[0]!;
assert.equal(registration.descriptor.id, GIT_PANEL_TOOL_ID);
assert.match(registration.descriptor.id, /^tool:[a-z0-9]+(?:[._-][a-z0-9]+)*$/);
assert.deepEqual(registration.descriptor.requiredCapabilities, ['READ']);
assert.equal(registration.descriptor.mutating, false);

const context = {
  schema: TOOL_RUNTIME_SCHEMA,
  invocationId: 'invoke-76',
  workspaceId,
  sourceOrchestrationId: 'orchestrator-76',
  sourceOrchestrationDigest: orchestrationDigest,
  sourceScopeLockId: 'scope-lock-76',
  sourceScopeLockDigest: lockDigest,
  scopeCandidateId: null,
  mutationAccess: null,
  tool: registration.descriptor,
  verifiedCapabilities: ['READ'],
  mutationAuthorized: false,
  scopeLockRequired: true,
  scopeLock: true,
} as unknown as ToolExecutionContext;

for (const [input, kind] of [
  [{ kind: 'status' }, 'status'],
  [{ kind: 'diff', staged: true, paths: ['src/a.ts'] }, 'diff'],
  [{ kind: 'log', maxCount: 25 }, 'log'],
  [{ kind: 'branches' }, 'branches'],
] as const) {
  const result = await registration.handler(context, input);
  const row = result as Record<string, unknown>;
  assert.equal(row.kind, kind);
  assert.equal(row.readCapabilityVerified, true);
  assert.equal(row.mutationAuthority, false);
  assert.equal(row.networkAuthority, false);
  assert.equal(row.secondGitRuntime, false);
}
assert.deepEqual(calls.map((call) => call[0]), ['status','diff','log','branches']);
assert.equal((calls[1]![2] as { staged: boolean }).staged, true);
assert.equal((calls[2]![2] as number), 25);

await assert.rejects(() => registration.handler(
  context,
  { kind: 'diff', paths: Array(33).fill('a') },
), /at most 32/);
await assert.rejects(() => registration.handler(
  context,
  { kind: 'log', maxCount: 101 },
), /between 1 and 100/);
await assert.rejects(() => registration.handler(
  { ...context, verifiedCapabilities: [] } as ToolExecutionContext,
  { kind: 'status' },
));
await assert.rejects(() => registration.handler(
  { ...context, mutationAuthorized: true } as ToolExecutionContext,
  { kind: 'status' },
));
await assert.rejects(() => registration.handler(
  { ...context, sourceScopeLockDigest: '0'.repeat(64) } as ToolExecutionContext,
  { kind: 'status' },
));
await assert.rejects(() => registration.handler(
  { ...context, workspaceId: 'gd_ws_22222222-2222-2222-2222-222222222222' } as ToolExecutionContext,
  { kind: 'status' },
));

console.log(JSON.stringify({
  ok: true,
  build: 76,
  readOnly: true,
  secondGitRuntime: false,
  operations: calls.map((call) => call[0]),
}));

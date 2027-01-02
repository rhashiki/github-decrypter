import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(file,'utf8');
const policy = JSON.parse(read('architecture.guardian.json'));
assert.ok(policy.currentBuild >= 78);
assert.equal(policy.phaseGates.intelligentUndoBuild,78);
assert.deepEqual(policy.intelligentUndoAuthority, {
  explicitSnapshots: true, conflictBlocksOutput: true, localDownload: true,
  repositoryMutation: false, automaticReplay: false, network: false, persistence: false,
});
const model = read('apps/studio/src/intelligent-undo.ts') + read('packages/protocol/src/undo.ts');
const panel = read('apps/studio/src/IntelligentUndo.tsx');
assert.match(read('apps/studio/src/App.tsx'), /<IntelligentUndo \/>/);
assert.match(model, /DIFF_VIEWER_MAX_LINES/);
assert.match(model, /DIFF_VIEWER_MAX_CHARACTERS/);
assert.match(panel, /plan\?\.status === 'ready'/);
assert.doesNotMatch(model + panel, /\b(?:fetch|WebSocket|XMLHttpRequest|localStorage|indexedDB|showSaveFilePicker|createWritable|writeFile|child_process|eval)\b|node:|dangerouslySetInnerHTML/);
console.log('Build 78 explicit snapshot and local export boundaries passed.');
assert.deepEqual(policy.undoHandoffAuthority, {
  loopbackOnly: true, singleUse: true, ttlMs: 60000, workspaceMutation: false,
});
const client = read('apps/studio/src/undo-handoff.ts');
assert.equal(client.match(/\bfetch\s*\(/g)?.length, 1);
assert.ok(client.includes("fetch('http://127.0.0.1:43110/v1/undo-handoff'"));
assert.doesNotMatch(client, /localStorage|indexedDB|writeFile|createWritable|console\./);
const server = read('apps/local/src/server.ts');
const handoff = server.slice(server.indexOf('async function serveUndoHandoff'),server.indexOf('function serveLedger'));
for (const term of ['request.socket.remoteAddress', 'request.headers.host', 'request.headers.origin',
  'request.headers.authorization', 'context.redeemUndo']) assert.ok(handoff.includes(term));
assert.doesNotMatch(handoff, /\.issue\(|\.writeFile|\.approve\(|console\./);
assert.deepEqual(policy.undoConsoleAuthority, {
  terminalOnly: true, interactiveOptIn: true, oneShotApproval: true, httpMutation: false,
});
const operator = read('apps/local/src/undo-console.ts');
assert.ok(read('apps/local/src/cli.ts').includes('process.stdin.isTTY && process.stderr.isTTY'));
for (const term of ['.verifyWrite()', '.approvals.consume(', 'review.preview', 'readUndoText(', 'planUndo(']) {
  assert.ok(operator.includes(term));
}
assert.doesNotMatch(operator, /issueGrant\(|\bfetch\(|node:child_process/);
assert.doesNotMatch(server, /UndoConsole|interactiveUndo\(|issueInteractive\(|replaceReviewed\(/);

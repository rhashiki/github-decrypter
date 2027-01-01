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
const model = read('apps/studio/src/intelligent-undo.ts');
const panel = read('apps/studio/src/IntelligentUndo.tsx');
assert.match(read('apps/studio/src/App.tsx'), /<IntelligentUndo \/>/);
assert.match(model, /DIFF_VIEWER_MAX_LINES/);
assert.match(model, /DIFF_VIEWER_MAX_CHARACTERS/);
assert.match(panel, /plan\?\.status === 'ready'/);
assert.doesNotMatch(model + panel, /\b(?:fetch|WebSocket|XMLHttpRequest|localStorage|indexedDB|showSaveFilePicker|createWritable|writeFile|child_process|eval)\b|node:|dangerouslySetInnerHTML/);
console.log('Build 78 explicit snapshot and local export boundaries passed.');

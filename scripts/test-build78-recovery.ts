import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ChangeTracker, DurableJobEngine, GitRuntime, LocalDatabase, WorkspaceManager,
  type CapabilityGrantId, type CapabilitySecurityAuthority, type OfflineExecutionCoordinator,
} from '../apps/local/src/index.js';
import { decodeUndoBundle, planUndo } from '../apps/studio/src/intelligent-undo.js';

const root = mkdtempSync(join(tmpdir(), 'axis-undo-'));
const db = new LocalDatabase({ path: join(root,'db.sqlite') });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
try {
  const dir = join(root, 'repo');
  execFileSync('git', ['init', '-q', dir]);
  const file = join(dir, 'a.txt');
  const before = '\uFEFForiginal\r\ntheme\r\n';
  const after = '\uFEFFgenerated\r\ntheme\r\n';
  const current = '\uFEFFgenerated\r\nlight\r\n';
  writeFileSync(file, before);
  execFileSync('git', ['add', 'a.txt'], {cwd: dir});
  execFileSync('git', ['-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','init'], {cwd: dir});
  db.open();
  const workspaces = new WorkspaceManager({ database: db });
  await workspaces.initialize();
  const workspace = workspaces.register(dir).id;
  const capabilities: Pick<CapabilitySecurityAuthority,'assertAuthorized'> = {
    async assertAuthorized(request, token) {
      if (request.requirements.some(r => r.capability === 'READ') && token !== 'ok') throw new Error('Denied');
      return 'test' as CapabilityGrantId;
    },
  };
  const offline = { status: () => ({ connectivity: 'online' }) } as Pick<OfflineExecutionCoordinator, 'status'>;
  const git = new GitRuntime({ workspaces, capabilities, offline });
  await git.initialize();
  const jobs = new DurableJobEngine({database: db});
  const jobId = (await jobs.enqueue({kind: 'undo-test', payload: {}})).id;
  const auth = {jobId, token:'ok'};
  const denied = {jobId, token:'write-only'};
  const tracker = new ChangeTracker({ database: db, workspaces, git, capabilities, processInstanceId:'axis-test' });
  await tracker.initialize();
  const capture = {path:'a.txt', beforeHash:hash(before), afterHash:hash(after)};
  await assert.rejects(tracker.beginAiChange(workspace, denied, capture), /Denied/);
  await assert.rejects(tracker.beginAiChange(workspace, auth, {...capture, beforeHash:hash('stale')}), /baseline/);
  const id = (await tracker.beginAiChange(workspace, auth, capture)).id;
  await assert.rejects(tracker.recoverUndo(id, auth), /completed/);
  writeFileSync(file, after);
  await tracker.completeAiChange(id, auth);
  writeFileSync(file, current);
  await assert.rejects(tracker.recoverUndo(id, denied), /Denied/);
  const bundle = await tracker.recoverUndo(id, auth);
  const history = tracker.readHistory().entries;
  assert.ok(history.some(row => row.transaction?.ref === bundle.transaction));
  assert.ok(!JSON.stringify(history).includes('generated'));
  const reference = {transaction: bundle.transaction, fileRef: history[0]!.fileRef};
  for (const wrong of [{transaction:'bad'}, {fileRef:'bad'}]) {
    assert.throws(() => decodeUndoBundle(JSON.stringify(bundle), {...reference, ...wrong}), /match/);
  }
  const texts = decodeUndoBundle(JSON.stringify(bundle), reference).map(input => input.text);
  assert.deepEqual(texts, [before,after,current]);
  const plan = planUndo(texts[0],texts[1],texts[2]);
  assert.ok(plan.status === 'ready' && plan.text === '\uFEFForiginal\r\nlight\r\n');
  for (const bad of [{before:0}, {after:'\0'}, {current:'\ud800'}, {current:'x\n'.repeat(801)}, {extra:true}, {transaction:'bad'}]) {
    assert.throws(() => decodeUndoBundle(JSON.stringify({...bundle,...bad})));
  }
  writeFileSync(file, 'overlap\r\ntheme\r\n');
  assert.equal(planUndo(before,after,(await tracker.recoverUndo(id, auth)).current).status, 'conflict');
  writeFileSync(file, before);
  const id2 = (await tracker.beginAiChange(workspace, auth, capture)).id;
  writeFileSync(file, current);
  await tracker.completeAiChange(id2, auth);
  await assert.rejects(tracker.recoverUndo(id2, auth), /unavailable/);
  writeFileSync(file, before);
  const id3 = (await tracker.beginAiChange(workspace, auth, capture)).id;
  writeFileSync(file, after);
  await tracker.cancelAiChange(id3, auth);
  await assert.rejects(tracker.recoverUndo(id3, auth), /completed/);
  unlinkSync(file);
  writeFileSync(join(dir,'other.txt'), 'other');
  symlinkSync('other.txt',file);
  await assert.rejects(tracker.recoverUndo(id, auth), /canonical/);
  await tracker.shutdown();
  await assert.rejects(tracker.recoverUndo(id, auth), /ready/);
  git.shutdown();
  workspaces.shutdown();
  console.log('Build 78 local transaction recovery and Studio bundle checks passed.');
} finally {
  if (db.isOpen) db.close();
  rmSync(root, {recursive:true, force:true});
}

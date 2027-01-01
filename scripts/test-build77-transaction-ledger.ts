import assert from 'node:assert/strict';
import { decodePage } from '../apps/studio/src/ledger-client.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalRuntimeDaemon, TransactionLedger } from '../apps/local/src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'gd-77-'));
const config = { host: '127.0.0.1', port: 0, lockPath: join(dir,'daemon.lock'),
  databasePath: join(dir,'local.sqlite3'), vaultKeyPath: join(dir,'vault.key') } as const;
const daemon = new LocalRuntimeDaemon({ config });
try {
  const ledger = daemon.transactionLedger;
  assert.throws(() => ledger.readPage(), /unavailable/);
  const address = await daemon.start();
  const url = address.origin + '/v1/transaction-ledger';
  const headers = { origin: 'http://127.0.0.1:5173', 'x-github-decrypter-client': 'gd-studio-ledger/1' };
  const query = (params: string, method = 'GET') => fetch(url + '?' + params, { headers, method });
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { origin: headers.origin } })).status, 403);
  assert.equal((await fetch(url, { headers: { ...headers, origin: 'https://example.org' } })).status, 403);
  assert.equal((await query('feed=changes', 'OPTIONS')).status, 204);
  assert.equal((await query('feed=changes', 'POST')).status, 405);
  for (const params of ['feed=all', 'feed=changes&feed=changes', 'feed=approvals&before=-1',
    'feed=changes&before=0', 'feed=changes&before=1.1', 'feed=changes&path=x']) {
    assert.equal((await query(params)).status, 400);
  }
  const repo = join(dir, 'private-repository');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '-q', '--allow-empty', '-m', 'fixture']);
  const workspace = daemon.workspaces.register(repo, 'Fixture');
  for (let n = 0; n < 27; n++) writeFileSync(join(repo, 'private-' + n + '.txt'), 'hidden-contents');
  await daemon.changeTracking.observeHumanChanges(workspace.id);
  const response = await query('feed=changes');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const raw = await response.json();
  assert.doesNotMatch(JSON.stringify(raw), /private-|hidden-contents|gd_ws_|state_digest|session_id/);
  const changes = decodePage(raw, 'changes');
  assert.equal(changes.entries.length, 25);
  assert.ok(changes.entries.every(row => row.label === 'human'));
  assert.ok(changes.nextBefore);
  const older = decodePage(await (await query('feed=changes&before=' + changes.nextBefore)).json(),
    'changes', changes.nextBefore);
  assert.equal(older.entries.length, 2);
  assert.equal(older.nextBefore, null);
  assert.throws(() => decodePage(raw, 'approvals'));
  assert.throws(() => decodePage({ ...raw, nextBefore: -1 }, 'changes'));
  assert.throws(() => decodePage({ ...raw, entries: [raw.entries[0], raw.entries[0]] }, 'changes'));
  assert.deepEqual(ledger.readPage().entries, []);
  const job = await daemon.jobs.enqueue({ kind: 'ledger.test', payload: null });
  const request = () => daemon.approvals.request({
    jobId: job.id, action: 'review', summary: 'private-summary', ttlMs: 60000,
    payloadDigest: 'a'.repeat(64),
    requirements: [{ capability: 'DESTRUCTIVE', resource: 'gd://workspace/project/a.txt' }],
  });
  const first = await request();
  const second = await request();
  const approval = await daemon.approvals.approve({ transactionId: first.id, actor: 'private-actor' });
  await daemon.approvals.consume(first.id, approval.receipt, first.payloadDigest);
  const approvals = await (await query('feed=approvals')).json();
  assert.doesNotMatch(JSON.stringify(approvals), /private-|receipt|payloadDigest|metadata|actor/);
  assert.equal(decodePage(approvals,'approvals').entries[0]?.label, 'consumed');
  const page = ledger.readPage(2);
  assert.deepEqual(page.entries.map(e => e.outcome), ['consumed','approved']);
  assert.ok(Object.isFrozen(page) && Object.isFrozen(page.entries) && Object.isFrozen(page.entries[0]));
  assert.ok(page.nextBefore);
  await daemon.approvals.cancel(second.id);
  const snapshot = daemon.audit.verifyIntegrity();
  assert.deepEqual(ledger.readPage(2, page.nextBefore).entries.map(e => e.transactionId), [second.id,first.id]);
  const history = ledger.readPage(10, undefined, first.id);
  assert.deepEqual(history.entries.map(e => e.outcome), ['consumed','approved','requested']);
  assert.deepEqual(ledger.readPage(10, undefined, second.id).entries.map(e => e.outcome), ['cancelled','requested']);
  for (const value of [approval.receipt, 'private-actor','private-summary',first.payloadDigest]) {
    assert.ok(!JSON.stringify(history).includes(value));
  }
  for (const invalid of [0, -1, 1.5, Infinity, NaN, 9999]) {
    assert.throws(() => ledger.readPage(invalid), RangeError);
    assert.throws(() => ledger.readPage(1, invalid), RangeError);
  }
  assert.throws(() => ledger.readPage(1, undefined, 'other'), TypeError);
  assert.deepEqual(daemon.audit.verifyIntegrity(), snapshot);
  const missing = new TransactionLedger({ status: () => daemon.audit.status(), getBySequence: () => null });
  assert.throws(() => missing.readPage(), /sequence/);
  await daemon.stop();
  assert.throws(() => ledger.readPage(), /unavailable/);
  const reopened = new LocalRuntimeDaemon({ config });
  try {
    await reopened.start();
    assert.deepEqual(reopened.transactionLedger.readPage(10, undefined, first.id), history);
  } finally { await reopened.stop(); }
  console.log('Transaction history passed across restart');
} finally {
  if (daemon.audit.status().ready) await daemon.stop();
  rmSync(dir, { recursive:true, force:true });
}

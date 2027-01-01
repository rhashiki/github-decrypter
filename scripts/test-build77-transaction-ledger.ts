import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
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
  assert.equal((await fetch(address.origin + '/v1/transaction-ledger')).status, 404);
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

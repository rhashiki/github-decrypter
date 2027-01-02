import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage } from './axis-read.mjs';

const binary = process.execPath;
const page = 'https://example.com/';
test('rejects invalid or private literal targets before execution', async () => {
  for (const target of ['http://example.com', 'https://127.1', 'https://[::1]',
    'file:///tmp/a','https://user@example.com','https://a.local.', 'https://example.com:9000', '--help']) {
    await assert.rejects(readPage([target], binary), /domínio público/);
  }
});
test('no user flags or implicit executable', async () => {
  await assert.rejects(readPage([page, '--help'], binary), /Uso/);
  await assert.rejects(readPage([page], 'obscura'), /absoluto/);
});
test('passes a single URL argument and treats page text as data', async () => {
  const url = page + '?a=1&b=$(example)';
  const result = await readPage([url], binary, async (file, args, opts) => {
    assert.equal(file, binary);
    assert.deepEqual(args, ['fetch', url, '--dump', 'text', '--timeout', '15']);
    assert.equal(opts.shell, false);
    assert.equal(opts.maxBuffer, 1048576);
    assert.equal(opts.timeout, 20000);
    assert.equal(opts.env.PATH, undefined);
    return {stdout:'  Ação\n'};
  });
  assert.deepEqual(result, {engine:'obscura', requestedUrl:url, untrustedText:'Ação'});
});
test('rejects empty documents', async () => {
  await assert.rejects(readPage([page], binary, async () => ({stdout:' '})), /sem texto/);
});
test('never retries with a different engine', async () => {
  let calls = 0;
  await assert.rejects(readPage([page], binary, async () => {calls++; throw Error('offline');}), /offline/);
  assert.equal(calls, 1);
});
test('real Obscura smoke test', {skip: process.env.AXIS_LIVE_TEST !== '1'}, async () => {
  const result = await readPage([page]);
  assert.match(result.untrustedText, /documentation examples/i);
});

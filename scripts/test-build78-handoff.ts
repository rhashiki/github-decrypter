import { UndoConsole } from '../apps/local/src/undo-console.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalRuntimeDaemon } from '../apps/local/src/index.js';
import { decodeUndoBundle } from '../apps/studio/src/intelligent-undo.js';

const dir = mkdtempSync(join(tmpdir(), 'axis-handoff-'));
const daemon = new LocalRuntimeDaemon({ config: {
  host:'127.0.0.1', port:0, lockPath:join(dir,'daemon.lock'),
  databasePath:join(dir,'db.sqlite'), vaultKeyPath:join(dir,'vault.key'),
}});
try {
  const address = await daemon.start();
  const url = address.origin + '/v1/undo-handoff';
  const repo = join(dir,'repo');
  execFileSync('git', ['init','-q',repo]);
  const file = join(repo,'a.txt');
  writeFileSync(file,'before');
  execFileSync('git', ['-C',repo,'add','a.txt']);
  execFileSync('git',['-C',repo,'-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','init']);
  const workspace = daemon.workspaces.register(repo).id;
  const jobId = (await daemon.jobs.enqueue({kind:'undo-handoff',payload:{}})).id;
  const resource = 'gd://workspace/' + workspace + '/files';
  const {grant, token} = daemon.capabilities.issueGrant({jobId,ttlMs:120000,claims:[
    {capability:'READ', resource,match:'exact'}, {capability:'WRITE',resource,match:'exact'},
  ]});
  const hash = (s:string) => createHash('sha256').update(s).digest('hex');
  const auth = {jobId,token};
  const {id} = await daemon.changeTracking.beginAiChange(workspace,auth,{
    interactive:true,path:'a.txt',beforeHash:hash('before'),afterHash:hash('after'),
  });
  writeFileSync(file,'after');
  await daemon.changeTracking.completeAiChange(id,auth);
  const issue = () => daemon.undoHandoff.issue(id,auth);
  const {code,transaction,fileRef} = await issue();
  const origin = 'http://127.0.0.1:5173';
  const headers = {origin,'x-axis-transaction':transaction,'x-axis-file':fileRef};
  const post = (key:string, extra:Record<string,string>={}) => fetch(url,{
    method:'POST', headers:{...headers,authorization:'Bearer '+key,...extra},
  });
  assert.equal((await fetch(url,{method:'OPTIONS',headers})).status,204);
  assert.equal((await fetch(url,{method:'POST',headers})).status,403);
  assert.equal((await post(code,{origin:'https://example.org'})).status,403);
  assert.equal((await post(code,{'x-axis-file':'0000000000000000'})).status,403);
  assert.equal((await post(code)).status,403);
  const old = await issue();
  const live = await issue();
  assert.equal((await post(old.code)).status,403);
  writeFileSync(file,'new current');
  const results = await Promise.all([post(live.code),post(live.code)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
  const success = results.find(r=>r.ok)!;
  assert.equal(success.headers.get('cache-control'),'no-store');
  const raw = await success.text();
  assert.deepEqual(decodeUndoBundle(raw,{transaction,fileRef}).map(i=>i.text),['before','after','new current']);
  for (const secret of [id,token,file,live.code]) assert.ok(!raw.includes(secret));
  const expire = await issue();
  const now = Date.now;
  try {
    Date.now = () => expire.expires + 1;
    assert.equal(await daemon.undoHandoff.redeem(expire.code,transaction,fileRef),null);
  } finally { Date.now = now; }
  const terminal = new UndoConsole(daemon);
  const refs = transaction + ' ' + fileRef;
  const load = async () => {
    const result = await terminal.command('undo ' + refs);
    assert.match(result, /^Studio code/);
    assert.equal((await post(result.split(' ').at(-1)!)).status,200);
  };
  const command = 'apply ' + refs + ' ' + hash(JSON.stringify([transaction,fileRef,'after','before']));
  const prepare = async () => {
    await load();
    const message = await terminal.command(command);
    assert.match(message,/Replace /);
    return message.match(/confirm [0-9a-f]{12}/)![0];
  };
  await load();
  assert.match(await terminal.command(command), /Unavailable/); // overlap
  writeFileSync(file,'after');
  const unused = (await terminal.command('undo ' + refs)).split(' ').at(-1)!;
  await terminal.command('cancel');
  assert.equal((await post(unused)).status,403);
  await load();
  assert.match(await terminal.command('apply ' + refs + ' ' + hash('wrong preview')), /Unavailable/);
  const cancelled = await prepare();
  await terminal.command('cancel');
  assert.match(await terminal.command(cancelled),/Unavailable/);
  const stale = await prepare();
  writeFileSync(file,'edited during review');
  assert.match(await terminal.command(stale),/Unavailable/);
  assert.equal(readFileSync(file,'utf8'),'edited during review');
  writeFileSync(file,'after');
  chmodSync(file,0o640);
  const confirmation = await prepare();
  assert.equal(await terminal.command(confirmation),'Undo applied.');
  assert.equal(readFileSync(file,'utf8'),'before');
  assert.equal(statSync(file).mode & 0o777,0o640);
  assert.match(await terminal.command(confirmation),/Unavailable/);
  writeFileSync(file,'after');
  const revoked = await prepare();
  const last = await issue();
  await daemon.capabilities.revokeGrant(grant.id,'test revocation');
  assert.equal((await post(last.code)).status,403);
  await assert.rejects(issue());
  assert.match(await terminal.command(revoked),/Unavailable/);
  assert.equal(readFileSync(file,'utf8'),'after');
  console.log('Local handoff passed with real grants, origin, expiry, revocation and single-use checks.');
} finally {
  await daemon.stop();
  rmSync(dir,{recursive:true,force:true});
}

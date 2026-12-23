import fs from 'node:fs';

const read=(path)=>fs.readFileSync(path,'utf8');
const policy=JSON.parse(read('architecture.guardian.json'));
const errors=[];
if(policy.currentBuild<76||policy.phaseGates?.gitPanelBuild!==76)errors.push('Build 76 Git Panel gate missing');
const authority=policy.gitPanelAuthority;
for(const key of ['toolRuntimeRequired','scopeLockRequired','readCapabilityOnly','registeredWorkspaceRequired','reuseCanonicalGitRuntime']) {
  if(authority?.[key]!==true)errors.push('Git Panel authority mismatch: '+key);
}
for(const key of [
  'secondGitRuntimeAllowed','mutationAuthority','networkAuthority','gitWriteAuthority',
  'directStudioTransport','capabilityGrantAuthority','validationAuthority','releaseAuthority',
])if(authority?.[key]!==false)errors.push('Git Panel gained unapproved authority: '+key);
if(authority?.toolId!=='tool:git-panel.query'||authority?.schema!=='gd-git-panel-query/1')
  errors.push('Git Panel identity drift');
if(JSON.stringify(authority?.operations)!==JSON.stringify(['status','diff','log','branches']))
  errors.push('Git Panel operation surface drift');
for(const [key,value] of Object.entries({minimumBuild:76,maxDiffPaths:32,maxPathCharacters:2048,maxLogEntries:100}))
  if(authority?.[key]!==value)errors.push('Git Panel bound mismatch: '+key);

const panel=read('apps/local/src/git-panel-runtime.ts');
const git=read('apps/local/src/git-runtime.ts');
const daemon=read('apps/local/src/daemon.ts');
const server=read('apps/local/src/server.ts');
for(const token of [
  "GIT_PANEL_TOOL_ID = 'tool:git-panel.query'","requiredCapabilities: Object.freeze(['READ'] as const)",
  'options.git.statusSnapshot','options.git.diff','options.git.log','options.git.branches',
  'readCapabilityVerified: true','mutationAuthority: false','networkAuthority: false','secondGitRuntime: false',
])if(!panel.includes(token))errors.push('Git Panel contract missing: '+token);
if(/\bchild_process\b|\bspawn\s*\(|\bexecSync\s*\(|\bexec\s*\(/.test(panel))
  errors.push('Git Panel introduced a second process executor');
for(const token of ['.clone(','.fetch(','.pull(','.checkout(','.createBranch(','.commit(','.push('])
  if(panel.includes(token))errors.push('Git Panel exposes mutation path: '+token);
if(!git.includes("spawn('git'")||!git.includes('shell: false')||!git.includes('DEFAULT_MAX_OUTPUT_BYTES'))
  errors.push('Canonical Git Runtime no longer provides bounded direct execution');
if(!daemon.includes("...createGitPanelToolRegistrations({ git: this.#git }, scopeLock)"))
  errors.push('Git Panel is not registered through the central Tool Runtime');
if(/\/v1\/git-panel(?:\/|['"`])/.test(server))errors.push('Direct Git Panel HTTP route is prohibited in Build 76');
if(fs.existsSync('.github/workflows'))errors.push('Hosted GitHub automation remains prohibited');
console.log(JSON.stringify({ok:errors.length===0,schema:'gd-build76-guardian/1',build:76,errors},null,2));
if(errors.length)process.exit(1);

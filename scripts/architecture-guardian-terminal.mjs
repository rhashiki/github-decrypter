import fs from 'node:fs';

const read=(path)=>fs.readFileSync(path,'utf8');
const policy=JSON.parse(read('architecture.guardian.json'));
const errors=[];
if(policy.currentBuild<75||policy.phaseGates?.terminalBuild!==75)errors.push('Build 75 terminal gate missing');
const authority=policy.terminalAuthority;
const expectedTrue={
  toolRuntimeRequired:true,scopeLockRequired:true,registeredWorkspaceRequired:true,
  directProcessOnly:true,workspaceWorkingDirectory:true,
};
for(const [key,value] of Object.entries(expectedTrue))if(authority?.[key]!==value)errors.push('Terminal authority mismatch: '+key);
for(const key of [
  'shellExecution','stdin','inheritEnvironment','inheritedSecrets','filesystemConfinement',
  'networkConfinement','processTreeConfinement','directStudioExecutionTransport',
  'capabilityGrantAuthority','approvalAuthority','validationAuthority','releaseAuthority',
])if(authority?.[key]!==false)errors.push('Terminal gained unapproved authority: '+key);
const required=['READ','WRITE','EXECUTE','NETWORK','DATABASE_WRITE','GIT_WRITE','DESTRUCTIVE','SECRETS'];
if(JSON.stringify(authority?.requiredCapabilities)!==JSON.stringify(required))errors.push('Terminal capability boundary mismatch');
for(const [key,value] of Object.entries({
  minimumBuild:75,maxArgs:64,maxArgumentCharacters:4096,maxOutputBytesPerStream:131072,
  defaultTimeoutMs:30000,maxTimeoutMs:120000,
}))if(authority?.[key]!==value)errors.push('Terminal bound mismatch: '+key);
if(authority?.toolId!=='tool:terminal.execute'||authority?.schema!=='gd-terminal-execution/1'
  ||authority?.scopeMutationAccess!=='execute')errors.push('Terminal identity or Scope Lock mode mismatch');

const runtime=read('apps/local/src/terminal-runtime.ts');
const daemon=read('apps/local/src/daemon.ts');
const server=read('apps/local/src/server.ts');
for(const token of [
  "TERMINAL_TOOL_ID = 'tool:terminal.execute'","shell: false","stdio: ['ignore', 'pipe', 'pipe']",
  'sanitizedEnvironment()','TERMINAL_MAX_OUTPUT_BYTES','TERMINAL_MAX_TIMEOUT_MS',
  "context.mutationAccess !== 'execute'","fullProcessCapabilitiesVerified: true",
])if(!runtime.includes(token))errors.push('Terminal runtime contract missing: '+token);
for(const capability of required)if(!runtime.includes("'"+capability+"'"))errors.push('Terminal runtime missing capability: '+capability);
if(/\benv\s*:\s*process\.env\b/.test(runtime))errors.push('Terminal may not inherit process.env');
if(/\bshell\s*:\s*true\b/.test(runtime)||/\bexecSync\s*\(|\bexec\s*\(/.test(runtime))errors.push('Terminal may not use shell execution');
if(!daemon.includes("createTerminalToolRegistrations")||!daemon.includes("...createTerminalToolRegistrations({ workspaces: this.#workspaces }, scopeLock)"))
  errors.push('Terminal is not registered through the central Tool Runtime');
if(/\/v1\/terminal(?:\/|['"`])/.test(server))errors.push('Direct Terminal HTTP execution route is prohibited');
if(fs.existsSync('.github/workflows'))errors.push('Hosted GitHub automation remains prohibited');
console.log(JSON.stringify({ok:errors.length===0,schema:'gd-build75-guardian/1',build:75,errors},null,2));
if(errors.length)process.exit(1);

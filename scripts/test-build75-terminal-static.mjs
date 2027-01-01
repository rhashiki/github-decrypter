import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=(path)=>fs.readFileSync(path,'utf8');
const architecture=JSON.parse(read('architecture.guardian.json'));
const root=JSON.parse(read('package.json'));
const local=JSON.parse(read('apps/local/package.json'));
assert.ok(architecture.currentBuild>=75);
assert.equal(architecture.phaseGates.terminalBuild,75);
assert.ok(Number(root.version.split('.')[2])>=75);
assert.ok(Number(local.version.split('.')[2])>=75);
assert.equal(architecture.terminalAuthority.toolId,'tool:terminal.execute');
assert.equal(architecture.terminalAuthority.shellExecution,false);
assert.equal(architecture.terminalAuthority.inheritedSecrets,false);
assert.equal(architecture.terminalAuthority.filesystemConfinement,false);
assert.equal(architecture.terminalAuthority.networkConfinement,false);
assert.equal(architecture.terminalAuthority.processTreeConfinement,false);
assert.deepEqual(architecture.terminalAuthority.requiredCapabilities,[
  'READ','WRITE','EXECUTE','NETWORK','DATABASE_WRITE','GIT_WRITE','DESTRUCTIVE','SECRETS',
]);
for(const file of [
  'apps/local/src/terminal-runtime.ts',
  'scripts/test-build75-terminal-runtime.ts',
  'scripts/architecture-guardian-terminal.mjs',
  'docs/builds/BUILD_75_TERMINAL.md',
])assert.ok(fs.existsSync(file),file);
assert.equal(fs.existsSync('.github/workflows'),false);
const runtime=read('apps/local/src/terminal-runtime.ts');
const daemon=read('apps/local/src/daemon.ts');
const server=read('apps/local/src/server.ts');
const validator=read('scripts/validate-server.mjs');
assert.ok(runtime.includes("spawn(executable, [...args]"));
assert.ok(runtime.includes('shell: false'));
assert.ok(runtime.includes('env: sanitizedEnvironment()'));
assert.ok(!runtime.includes('env: process.env'));
assert.ok(runtime.includes("context.mutationAccess !== 'execute'"));
assert.ok(runtime.includes('processTreeConfinement: false'));
assert.ok(daemon.includes('createTerminalToolRegistrations'));
assert.ok(!server.includes('/v1/terminal'));
assert.ok(root.scripts.guardian.includes('architecture-guardian-terminal.mjs'));
assert.ok(root.scripts.ci.includes('check:build75'));
assert.ok(root.scripts['check:build75'].includes('test-build75-terminal-runtime.ts'));
assert.ok(root.scripts['validate:build75'].includes('--build75'));
assert.ok(validator.includes("process.argv.includes('--build75')"));
console.log(JSON.stringify({ok:true,build:75,staticGuards:true}));

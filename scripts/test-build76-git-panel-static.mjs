import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=(path)=>fs.readFileSync(path,'utf8');
const architecture=JSON.parse(read('architecture.guardian.json'));
const root=JSON.parse(read('package.json'));
const local=JSON.parse(read('apps/local/package.json'));
assert.ok(architecture.currentBuild>=76);
assert.equal(architecture.phaseGates.gitPanelBuild,76);
assert.ok(Number(root.version.split('.')[2])>=76);
assert.ok(Number(local.version.split('.')[2])>=76);
assert.equal(architecture.gitPanelAuthority.toolId,'tool:git-panel.query');
assert.equal(architecture.gitPanelAuthority.readCapabilityOnly,true);
assert.equal(architecture.gitPanelAuthority.reuseCanonicalGitRuntime,true);
assert.equal(architecture.gitPanelAuthority.secondGitRuntimeAllowed,false);
assert.equal(architecture.gitPanelAuthority.mutationAuthority,false);
assert.equal(architecture.gitPanelAuthority.networkAuthority,false);
assert.deepEqual(architecture.gitPanelAuthority.operations,['status','diff','log','branches']);
for(const file of [
  'apps/local/src/git-panel-runtime.ts',
  'scripts/test-build76-git-panel-runtime.ts',
  'scripts/architecture-guardian-git-panel.mjs',
  'docs/builds/BUILD_76_GIT_PANEL.md',
])assert.ok(fs.existsSync(file),file);
assert.equal(fs.existsSync('.github/workflows'),false);
const panel=read('apps/local/src/git-panel-runtime.ts');
const daemon=read('apps/local/src/daemon.ts');
const server=read('apps/local/src/server.ts');
const validator=read('scripts/validate-server.mjs');
assert.equal(/\bchild_process\b|\bspawn\s*\(|\bexecSync\s*\(|\bexec\s*\(/.test(panel),false);
for(const token of ['statusSnapshot','options.git.diff','options.git.log','options.git.branches'])assert.ok(panel.includes(token),token);
assert.ok(panel.includes("requiredCapabilities: Object.freeze(['READ'] as const)"));
assert.ok(panel.includes('mutationAuthority: false'));
assert.ok(panel.includes('secondGitRuntime: false'));
assert.ok(daemon.includes('createGitPanelToolRegistrations'));
assert.ok(!server.includes('/v1/git-panel'));
assert.ok(root.scripts.guardian.includes('architecture-guardian-git-panel.mjs'));
assert.ok(root.scripts.ci.includes('check:build76'));
assert.ok(root.scripts['check:build76'].includes('test-build76-git-panel-runtime.ts'));
assert.ok(root.scripts['validate:build76'].includes('--build76'));
assert.ok(validator.includes("process.argv.includes('--build76')"));
console.log(JSON.stringify({ok:true,build:76,staticGuards:true}));

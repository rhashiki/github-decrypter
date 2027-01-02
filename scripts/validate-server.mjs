import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');

// Acceptance reports must identify the exact Git checkout they validated.
function gitOutput(args) {
 const result=spawnSync('git',args,{cwd:root,encoding:'utf8',timeout:10000});
 return result.status===0 && !result.error ? result.stdout.trim() : null;
}
const sourceCommit=gitOutput(['rev-parse','HEAD']);
// An untracked source can change test results without changing HEAD. Ignore only Git-ignored
// artifacts (node_modules, reports, dist), never newly created source files.
const trackedTreeCleanBefore=gitOutput(['status','--porcelain','--untracked-files=all'])==='';
const version=JSON.parse(readFileSync(resolve(root,'architecture.guardian.json'),'utf8')).currentBuild;
const targeted=process.argv.includes('--build78') || process.argv.includes('--build77') || process.argv.includes('--build73') || process.argv.includes('--build74') || process.argv.includes('--build75') || process.argv.includes('--build76') || process.argv.includes('--current');
if(process.argv.includes('--build73') && version!==73){console.error('Build 73 validation requires Build 73 checkout.');process.exit(2);}
if(process.argv.includes('--build74') && version!==74){console.error('Build 74 validation requires Build 74 checkout.');process.exit(2);}
if(process.argv.includes('--build75') && version!==75){console.error('Build 75 validation requires Build 75 checkout.');process.exit(2);}
if(process.argv.includes('--build76') && version!==76){console.error('Build 76 validation requires Build 76 checkout.');process.exit(2);}
if(process.argv.includes('--build77') && version!==77){console.error('Build 77 validation requires Build 77 checkout.');process.exit(2);}
if(process.argv.includes('--build78') && version!==78){console.error('Build 78 validation requires Build 78 checkout.');process.exit(2);}
const jobs=[
 ['No GitHub automation',process.execPath,['scripts/architecture-guardian-workflow-write.mjs']],
 ['Architecture checks', 'pnpm',['run','guardian']],
 ['Build '+version+' tests','pnpm',['run','check:build'+version]],
 ...(version>=73?[['Code Intelligence TypeScript','pnpm',['--filter','@github-decrypter/code-intelligence','run','typecheck']]]:[]),
 ['Local Runtime TypeScript','pnpm',['--filter','@github-decrypter/local','run','typecheck']],
 ['Studio TypeScript','pnpm',['--filter','@github-decrypter/studio','run','typecheck']],
 ['Studio production bundle','pnpm',['--filter','@github-decrypter/studio','run','build']],
];
if(!targeted) jobs.splice(2,1,['Historical regression suite','pnpm',['run','ci']]);
if(existsSync(resolve(root,'.github','workflows'))){
 console.error('Forbidden GitHub workflow directory exists.');process.exit(1);
}
const results=[];
for(const [label,binary,args] of jobs){
 const start=Date.now();
 process.stdout.write('\n=== '+label+' ===\n');
 const run=spawnSync(binary,args,{cwd:root,stdio:'inherit',shell:process.platform==='win32',
  env:{...process.env,CI:'1',GD_WORKFLOW_GUARD_ROOT:''},timeout:45*60*1000});
 const ok=run.status===0 && !run.error;
 results.push({label,ok,durationMs:Date.now()-start,status:run.status,error:run.error?.message??null});
 if(!ok)break;
}
const sourceCommitStable=sourceCommit!==null && /^[a-f0-9]{40}$/.test(sourceCommit)
 && gitOutput(['rev-parse','HEAD'])===sourceCommit;
const trackedTreeCleanAfter=gitOutput(['status','--porcelain','--untracked-files=all'])==='';
const accepted=results.length===jobs.length && results.every(x=>x.ok)
 && sourceCommitStable && trackedTreeCleanBefore && trackedTreeCleanAfter;
const report={schema:'gd-server-validation/2',build:version,executedLocally:true,
 usesGitHubActions:false,scope:targeted?'current-build':'full-regression',
 sourceCommit,sourceCommitStable,trackedTreeCleanBefore,trackedTreeCleanAfter,
 ok:accepted,results};
const reportPath=resolve(root,'reports','server-validation-'+version+'.json');
mkdirSync(resolve(root,'reports'),{recursive:true});
writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n','utf8');
console.log(JSON.stringify({...report,reportPath},null,2));
if(!accepted)process.exit(1);

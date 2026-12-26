import {build} from 'esbuild';
import {readdir,mkdir,cp,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {availableParallelism} from 'node:os';
import {fileURLToPath} from 'node:url';
import {buildCandidate} from './build.mjs';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const rawConcurrency = process.env.SHELV_SESSION_TEST_CONCURRENCY;
let concurrency = Math.max(1, Math.min(4, availableParallelism()));
if (rawConcurrency !== undefined) {
  if (!/^[1-9]\d*$/.test(rawConcurrency)) {
    throw new Error(`Invalid SHELV_SESSION_TEST_CONCURRENCY: ${JSON.stringify(rawConcurrency)}`);
  }
  concurrency = Number.parseInt(rawConcurrency, 10);
}
// Existing fixture imports use this generated directory. Copy the current site;
// never rerun the retired R2 migration over an already composed portal.
const fixtureSite=new URL('../../candidate/site/',import.meta.url);
await rm(fixtureSite,{recursive:true,force:true});
await cp(new URL('../../../site/',import.meta.url),fixtureSite,{recursive:true});
await buildCandidate({advisor:true,force:true});
await mkdir('.test-build',{recursive:true});
const entries=(await readdir('tests')).filter(f=>f.endsWith('.test.ts')).map(f=>`tests/${f}`);
await build({entryPoints:entries,outdir:'.test-build',bundle:true,platform:'node',format:'esm',packages:'external'});
const result=spawnSync(process.execPath,['--test',`--test-concurrency=${concurrency}`,...entries.map(f=>f.replace('tests/','.test-build/').replace('.ts','.js'))],{
  stdio:'inherit',
  env:{...process.env,SHELV_PREBUILT_CANDIDATE:'1'},
});
process.exitCode=result.status??1;

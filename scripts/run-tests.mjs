import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

const requested = process.argv.slice(2);
const files = (requested.length > 0
  ? requested
  : readdirSync('tests')
      .filter((name) => name.endsWith('.test.ts'))
      .sort()
      .map((name) => join('tests', name)));

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

const parsedConcurrency = Number(process.env.TEST_CONCURRENCY);
const concurrency = Math.max(
  1,
  Number.isFinite(parsedConcurrency) && parsedConcurrency > 0
    ? Math.floor(parsedConcurrency)
    : availableParallelism(),
);

function runFile(file) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(process.execPath, ['--experimental-strip-types', file], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => {
      resolve({
        file,
        code: 1,
        signal: null,
        stdout: '',
        stderr: String(error),
        durationMs: performance.now() - start,
      });
    });
    child.on('close', (code, signal) => {
      resolve({
        file,
        code: code ?? 1,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        durationMs: performance.now() - start,
      });
    });
  });
}

const started = performance.now();
const results = new Array(files.length);
let nextIndex = 0;

async function worker() {
  while (true) {
    const index = nextIndex;
    nextIndex += 1;
    if (index >= files.length) {
      return;
    }
    results[index] = await runFile(files[index]);
  }
}

await Promise.all(
  Array.from({ length: Math.min(concurrency, files.length) }, () => worker()),
);

const failed = results.filter((entry) => entry.code !== 0);
for (const entry of failed) {
  process.stderr.write(
    `\nFAIL ${entry.file} (exit=${entry.code}${entry.signal ? `, signal=${entry.signal}` : ''}, ${(entry.durationMs / 1000).toFixed(2)}s)\n`,
  );
  if (entry.stdout) {
    process.stderr.write(entry.stdout);
    if (!entry.stdout.endsWith('\n')) {
      process.stderr.write('\n');
    }
  }
  if (entry.stderr) {
    process.stderr.write(entry.stderr);
    if (!entry.stderr.endsWith('\n')) {
      process.stderr.write('\n');
    }
  }
}

const elapsedSec = ((performance.now() - started) / 1000).toFixed(2);
const passed = files.length - failed.length;
console.log(
  `Passed ${passed}/${files.length} test files in ${elapsedSec}s (concurrency=${concurrency})`,
);
process.exit(failed.length === 0 ? 0 : 1);

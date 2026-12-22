// Run from static/main-custom-ui: node ../../verifier/benchmark.mjs
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const { rolldown } = await import(pathToFileURL(resolve(here, '../static/main-custom-ui/node_modules/rolldown/dist/index.mjs')).href);
const work = mkdtempSync(join(tmpdir(), 'king-bench-'));
const build = await rolldown({ input: join(here, 'src/benchmark.ts'), platform: 'node', logLevel: 'warn' });
await build.write({ file: join(work, 'bench.mjs'), format: 'esm' });
const run = spawnSync(process.execPath, ['--expose-gc', join(work, 'bench.mjs'), work], { encoding: 'utf8', maxBuffer: 1 << 26 });
if (run.status !== 0) { console.error(run.stderr); process.exit(1); }
console.log(run.stdout);
// The command-line tool in its own process: wall time and peak memory from the operating system.
const cli = join(here, 'dist/king-verify.mjs');
for (const [label, file] of [['small sample', join(here, 'samples/passport-valid.json')], ['largest passport', join(work, 'passport-large.json')], ['largest receipt', join(work, 'passport-bigreceipt.json')]]) {
  const timed = spawnSync('/usr/bin/time', ['-l', process.execPath, cli, 'verify', file, '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const peak = /(\d+)\s+maximum resident set size/.exec(timed.stderr)?.[1]; const real = /([\d.]+)\s+real/.exec(timed.stderr)?.[1];
  const verdict = JSON.parse(timed.stdout).summary.verdict;
  console.log(`${label}: cli ${real}s wall, peak ${Math.round(Number(peak) / 1048576)} MB resident, verdict ${verdict}, file ${Math.round(readFileSync(file).length / 1024)} KB`);
}

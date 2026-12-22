// Builds the standalone verifier. Run from static/main-custom-ui: npm run build:verifier
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const { rolldown } = await import(pathToFileURL(resolve(here, '../static/main-custom-ui/node_modules/rolldown/dist/index.mjs')).href);
const dist = join(here, 'dist'); mkdirSync(dist, { recursive: true });

async function bundle(input, file, extra = {}) {
  const build = await rolldown({ input: join(here, input), logLevel: 'warn', ...extra });
  await build.write({ file: join(dist, file), format: extra.platform === 'browser' ? 'iife' : 'esm', minify: false });
}
await bundle('src/cli.ts', 'king-verify.mjs', { platform: 'node' });
await bundle('src/browser.ts', 'king-verify.browser.js', { platform: 'browser', resolve: { alias: { 'node:crypto': join(here, 'src/shim-crypto.ts') } } });
// One self-contained page: the script is inline, so there is nothing to fetch and nothing to host.
const page = readFileSync(join(here, 'page.html'), 'utf8').replace('/*SCRIPT*/', () => readFileSync(join(dist, 'king-verify.browser.js'), 'utf8').replace(/<\/script/gi, '<\\/script'));
writeFileSync(join(dist, 'king-verify.html'), page);
rmSync(join(dist, 'king-verify.browser.js'));
await bundle('src/samples.ts', '.samples.mjs', { platform: 'node' });
const samples = spawnSync(process.execPath, [join(dist, '.samples.mjs'), join(here, 'samples')], { encoding: 'utf8' });
rmSync(join(dist, '.samples.mjs'));
if (samples.status !== 0) { console.error(samples.stderr); process.exit(1); }
const sums = ['king-verify.mjs', 'king-verify.html'].map((name) => `${createHash('sha256').update(readFileSync(join(dist, name))).digest('hex')}  ${name}`);
writeFileSync(join(dist, 'SHA256SUMS'), `${sums.join('\n')}\n`);
console.log(sums.join('\n'));

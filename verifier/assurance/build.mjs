/** Optional standalone output, isolated from the historical Passport distribution. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const { rolldown } = await import(pathToFileURL(join(root, 'static/main-custom-ui/node_modules/rolldown/dist/index.mjs')).href);
const dist = join(here, 'dist');
mkdirSync(dist, { recursive: true });
async function bundle(input, file, options) {
  const build = await rolldown({ input: join(here, input), logLevel: 'warn', ...options });
  try { await build.write({ file: join(dist, file), format: options.platform === 'browser' ? 'iife' : 'esm', minify: false }); }
  finally { await build.close(); }
}
await bundle('src/cli.ts', 'king-assurance-verify.mjs', { platform: 'node' });
await bundle('src/browser.ts', '.browser.js', { platform: 'browser', resolve: { alias: { 'node:crypto': join(root, 'verifier/src/shim-crypto.ts') } } });
const script = readFileSync(join(dist, '.browser.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
const scriptHash = createHash('sha256').update(script).digest('base64');
const page = readFileSync(join(here, 'page.html'), 'utf8').replace('SCRIPT_HASH', scriptHash).replace('/*SCRIPT*/', () => script);
writeFileSync(join(dist, 'king-assurance-verify.html'), page);
rmSync(join(dist, '.browser.js'));
const sums = ['king-assurance-verify.mjs', 'king-assurance-verify.html'].map(file => `${createHash('sha256').update(readFileSync(join(dist, file))).digest('hex')}  ${file}`);
writeFileSync(join(dist, 'SHA256SUMS'), sums.join('\n') + '\n');
console.log(sums.join('\n'));

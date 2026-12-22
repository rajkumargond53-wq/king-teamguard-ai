// Run from static/main-custom-ui:  node ../../pqc/build.mjs
// Bundles the offline signer with the repository's rolldown. The ML-DSA library is bundled in, so the output runs without node_modules.
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const { rolldown } = await import(pathToFileURL(resolve(here, '../static/main-custom-ui/node_modules/rolldown/dist/index.mjs')).href);
for (const [input, file] of [['src/cli.ts', 'dist/king-pqc.mjs'], ['src/benchmark.ts', 'dist/king-pqc-benchmark.mjs'], ['src/sample.ts', 'dist/king-pqc-sample.mjs']]) {
  if (!(await import('node:fs')).existsSync(resolve(here, input))) continue;
  const build = await rolldown({ input: resolve(here, input), platform: 'node', logLevel: 'warn' });
  await build.write({ file: resolve(here, file), format: 'esm' });
}
console.log('built pqc/dist');

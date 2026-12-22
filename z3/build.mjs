// Run from static/main-custom-ui:  node ../../z3/build.mjs
// Bundles the Z3 command line and its worker with the repository's own rolldown. z3-solver stays external,
// because its WebAssembly file is loaded from node_modules at run time.
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const { rolldown } = await import(pathToFileURL(resolve(here, '../static/main-custom-ui/node_modules/rolldown/dist/index.mjs')).href);
for (const [input, file] of [['src/cli.ts', 'dist/king-z3.mjs'], ['src/worker.ts', 'dist/king-z3-worker.mjs'], ['src/sample.ts', 'dist/king-z3-sample.mjs'], ['src/benchmark.ts', 'dist/king-z3-benchmark.mjs']]) {
  const build = await rolldown({ input: resolve(here, input), platform: 'node', external: ['z3-solver'], logLevel: 'warn' });
  await build.write({ file: resolve(here, file), format: 'esm' });
}
console.log('built z3/dist');

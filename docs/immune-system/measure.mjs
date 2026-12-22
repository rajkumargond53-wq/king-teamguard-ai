// Local synthetic measurement only. Uses the project's existing bundler without installation.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = new URL('../../', import.meta.url);
const { rolldown } = await import(new URL('static/main-custom-ui/node_modules/rolldown/dist/index.mjs', root));
const directory = mkdtempSync(join(tmpdir(), 'king-immune-measure.'));
try {
  const bundle = await rolldown({ input: fileURLToPath(new URL('./measure.ts', import.meta.url)), platform: 'node' });
  const file = join(directory, 'measure.mjs'); await bundle.write({ file, format: 'esm' }); await bundle.close();
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  process.stdout.write(result.stdout); process.stderr.write(result.stderr); process.exitCode = result.status ?? 1;
} finally { rmSync(directory, { recursive: true }); }

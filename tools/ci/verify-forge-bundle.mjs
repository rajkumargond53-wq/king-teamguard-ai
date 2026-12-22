/**
 * Reproducible offline check that bundles all backend handler modules declared in manifest.yml
 * using the installed Forge CLI's @forge/bundler package (zero network access, zero repo writes).
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../..');

function resolveBundlerEntry() {
  const local = join(root, 'node_modules/@forge/bundler/out/index.js');
  if (existsSync(local)) return local;
  const located = spawnSync('which', ['forge'], { encoding: 'utf8' });
  const forgeBin = located.status === 0 ? located.stdout.trim() : '';
  if (forgeBin) {
    let current = dirname(realpathSync(forgeBin));
    for (let depth = 0; depth < 6; depth++) {
      const candidate = join(current, 'node_modules/@forge/bundler/out/index.js');
      if (existsSync(candidate)) return candidate;
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  throw new Error('Could not locate installed @forge/bundler. Install @forge/cli or verify forge is on PATH.');
}

function readHandlerModules(manifestPath) {
  const text = readFileSync(manifestPath, 'utf8');
  const modules = new Set();
  for (const match of text.matchAll(/^\s+handler:\s*([A-Za-z0-9_./-]+)\.[A-Za-z0-9_]+\s*$/gm)) {
    modules.add(match[1]);
  }
  if (!modules.size) throw new Error('No function handlers found in manifest.yml.');
  return [...modules].sort().map((mod) => ({ module: mod, func: 'handler' }));
}

const bundlerPath = resolveBundlerEntry();
const { getEntryPoints, getNodeBundler } = await import(pathToFileURL(bundlerPath).href);
const handlers = readHandlerModules(join(root, 'manifest.yml'));
const entryPoints = getEntryPoints(handlers.map(({ module, func }) => ({ module, func })));
const logger = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, log() {} };
const wrapperProvider = {
  async getNodeRuntimeWrapper() { return { script: '', source: 'offline-stub', version: 'offline' }; },
  async getNodeRuntimeLoader() { return { script: '', source: 'offline-stub', version: 'offline' }; },
};
const configReader = { async readConfig() { return { app: {} }; } };

const prevCwd = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), 'king-forge-bundle-check.'));
let bundlerOutputDir = null;
try {
  process.chdir(root);
  const bundler = getNodeBundler(logger, wrapperProvider, configReader);
  const result = await bundler.bundle({ appDirectory: root, entryPoints });
  bundlerOutputDir = result.outputDir;
  const meta = result.metadata ?? { jsFiles: 0, tsFiles: 0, errors: 0 };
  const summary = {
    bundler: bundlerPath,
    entryPoints: entryPoints.map((entry) => entry.name),
    jsFiles: meta.jsFiles,
    tsFiles: meta.tsFiles,
    errors: meta.errors,
  };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  if (meta.errors > 0) process.exitCode = 1;
} finally {
  process.chdir(prevCwd);
  rmSync(scratch, { recursive: true, force: true });
  if (bundlerOutputDir && bundlerOutputDir.startsWith(tmpdir())) {
    rmSync(bundlerOutputDir, { recursive: true, force: true });
  }
}

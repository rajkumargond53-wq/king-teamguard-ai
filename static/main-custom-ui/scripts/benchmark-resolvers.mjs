// Local timing of the real Forge resolvers on the bundled synthetic scenario.
// Usage: npm run benchmark:resolvers -- [runs] [path to another src folder]
// Run it on two builds: equal digests mean that the reported results are identical.
//
// It loads src/jira-admin-page.js unchanged. Only the Forge API and
// storage packages are replaced, because they need Atlassian's platform. Both scenario resolvers make
// no Jira request and store nothing, so the stubs are never asked for data.
// These are local timings: Forge has less memory and a slower processor.
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const source = resolve(process.argv[3] ?? new URL('../../../src', import.meta.url).pathname);
const stubs = {
  // The real package. Node wraps its CommonJS default once more than the Forge bundler does.
  '@forge/resolver': `import { createRequire } from 'node:module'; export default createRequire(${JSON.stringify(import.meta.url)})(${JSON.stringify(new URL('../../../node_modules/@forge/resolver', import.meta.url).pathname)}).default;`,
  '@forge/api': 'export default { asUser() { throw new Error("not used"); } }; export const route = String.raw;',
  '@forge/kvs': 'const any = new Proxy({}, { get: () => () => ({}) }); export default {}; export class Filter { and() { return this; } } export { any as FilterConditions, any as Sort, any as WhereConditions };',
};
registerHooks({
  resolve: (name, context, next) => {
    if (name in stubs) return { url: `stub:${name}`, shortCircuit: true };
    // The Forge bundler accepts imports without an extension. Node does not.
    try { return next(name, context); } catch (error) { if (name.startsWith('.') && error.code === 'ERR_MODULE_NOT_FOUND') return next(`${name}.ts`, context); throw error; }
  },
  load: (url, context, next) => url.startsWith('stub:') ? { format: 'module', source: stubs[url.slice(5)], shortCircuit: true } : next(url, context),
});

const runs = Number(process.argv[2] ?? 7);
const { handler } = await import(pathToFileURL(`${source}/jira-admin-page.js`).href);
const invoke = async (functionKey, payload) => {
  const response = await handler({ call: { functionKey, payload }, context: { cloudId: 'bench', accountId: 'bench' } }, { principal: { accountId: 'bench' } });
  if (!response.ok) throw new Error(`${functionKey}: ${response.error.code}`);
  return response.data;
};
// Audit lines would mix with the report.
console.info = () => {};
const { scenario } = await import(pathToFileURL(`${source}/scenario/release-crisis.js`).href);
const base = { projectKeys: [scenario.projectKey], seed: 314159, deadline: scenario.deadline, durationAssumptions: [] };
// The same limits that Release Rescue shows when the scenario opens.
const recovery = { targetProbability: scenario.targetProbability, shortenDays: 2, allowParallel: true, extendDeadlineDays: 0, optionalIssueKeys: scenario.optionalIssueKeys, requiredApproval: 'human', combineChanges: true, confirmedOverlaps: scenario.confirmedOverlaps };
const workloads = {
  loadScenario: ['loadScenario', {}, () => ''],
  forecast: ['runScenarioAnalysis', base, (data) => data.monteCarlo.resultHash],
  recoverySearch: ['runScenarioAnalysis', { ...base, recovery }, (data) => `${data.phase4a.state}/${data.recovery.combined?.state} ${data.phase4a.result.evidence.digest} ${data.recovery.combined?.digest}`],
  historyAndBacktest: ['runScenarioHistory', { projectKeys: base.projectKeys, seed: base.seed, deadline: base.deadline }, (data) => `${data.accuracy.releases.usable}/${data.accuracy.releases.found} ${data.forecast.digest} ${data.accuracy.digest}`],
};
for (const [name, [key, payload, describe]] of Object.entries(workloads)) {
  const times = []; const digests = new Set(); let detail = '';
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now(); const data = await invoke(key, payload); times.push(performance.now() - started);
    detail = describe(data); digests.add(createHash('sha256').update(detail).digest('hex').slice(0, 16));
  }
  const first = times[0]; times.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, firstMs: +first.toFixed(1), medianMs: +times[runs >> 1].toFixed(1), minMs: +times[0].toFixed(1), maxMs: +times.at(-1).toFixed(1), repeatable: digests.size === 1, detail }));
}

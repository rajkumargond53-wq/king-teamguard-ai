// Local benchmark of the recovery search on synthetic graphs of 30 to 1,000 issues.
// Usage: node benchmarks/search.mjs <absolute path to an engine runtime folder>
// Run it on two builds: equal digests mean every returned figure is identical.
// These are local timings. Forge has less memory and a slower processor.
import { createHash } from 'node:crypto';
const root = process.argv[2];
const { optimizeDecisionPlans } = await import(`${root}/phase4a.js`); const { searchCombinations } = await import(`${root}/combined.js`);
const { mulberry32 } = await import(`${root}/engine.js`);
const median = (v) => v.sort((a, b) => a - b)[v.length >> 1];
for (const size of [30, 100, 300, 1000]) {
  const random = mulberry32(size); const keys = Array.from({ length: size }, (_, i) => `BIG-${i + 1}`);
  const make = () => ({ schemaVersion: '1.0.0', tenantSnapshotId: 'bench', capturedAt: '2026-03-02T09:00:00.000Z', projectKeys: ['BIG'], deadline: '2026-12-31T23:59:59.000Z', issues: keys.map((issueKey) => ({ issueKey, projectKey: 'BIG', summary: '', status: '', statusCategory: 'new', priority: null, dueDate: null, updatedAt: null })), dependencies, durationsByIssue });
  const dependencies = []; for (let i = 1; i < size; i++) for (const step of [1, 7]) if (i % 10 && i - step >= 0 && random() < 0.6) dependencies.push({ predecessor: keys[i - step], successor: keys[i], relation: 'blocks', source: 'jira-issue-link', assumptionId: null });
  const durationsByIssue = Object.fromEntries(keys.map((key) => { const a = 1 + random() * 3; return [key, { kind: 'triangular', optimisticDays: a, mostLikelyDays: a * 1.5, pessimisticDays: a * 3, source: 'human-estimate', assumptionId: key }]; }));
  const request = { schemaVersion: '1.0.0', seed: 314159, retrievalState: 'complete', scopeClassifications: Object.fromEntries(keys.map((k) => [k, 'unclassified'])), interventions: keys.slice(0, 8).map((issueKey) => ({ kind: 'reduce-duration', issueKey, days: 0.5, rationale: 'bench' })), maxOvertimeDays: 0, deadlinePriority: 0.6, scopePriority: 0.2, policy: { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false } };
  const one = []; const all = []; let digest; let count;
  for (let trial = 0; trial < (size > 300 ? 3 : 7); trial++) { const input = make(); let t = performance.now(); const singles = await optimizeDecisionPlans(input, request, { budgetMs: 1e9, clock: () => 0, retrievalState: 'complete' }); one.push(performance.now() - t); const combos = await searchCombinations(input, request, singles, { budgetMs: 1e9, clock: () => 0 }); all.push(performance.now() - t); count = singles.evaluated + combos.evaluated; digest = createHash('sha256').update(singles.evidence.digest + combos.digest + JSON.stringify([singles, combos])).digest('hex').slice(0, 16); }
  console.log(`${size} issues, ${dependencies.length} links, ${count} plans: singles ${median(one).toFixed(0)} ms, with combinations ${median(all).toFixed(0)} ms, digest ${digest}`);
}

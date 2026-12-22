// Local timing of the symbolic policy core. Usage: npm run benchmark:symbolic -- [runs]
// These are local timings: Forge has less memory and a slower processor.
import { enforceRules, evaluateFacts, findConflicts, LIMITS, POLICY_SCHEMA } from '../../../src/quant/runtime/symbolic.js';
import { limitsPolicy, reviewPlans } from '../../../src/quant/runtime/policy-review.js';

const runs = Number(process.argv[2] ?? 200);
const policy = { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'dual', requireCompleteEvidence: true, requireVerifiedReceipt: false };
const plan = (n) => ({ id: `p${n}`, intervention: { kind: 'reduce-duration', issueKey: `A-${n % 1000 + 1}`, days: 1, rationale: 'x' }, outcome: { deadlineProbability: (n % 101) / 100 }, adjustedDeadlineProbability: (n % 101) / 100, originalDeadlineProbability: (n % 101) / 100, affectedIssues: [], overtimeDays: 0, costImpact: null, violations: [] });
const scope = Object.fromEntries(Array.from({ length: 1000 }, (_, n) => [`A-${n + 1}`, 'unclassified']));
const review = (count, organization = []) => { const input = { plans: Array.from({ length: count }, (_, n) => plan(n)), policy, gate: { unconfirmed: [] }, scope, retrievalState: 'complete', live: true, ageHours: 0, organization }; return () => reviewPlans(input); };
// The largest policy that is accepted: 64 rules in all, each with a full condition.
const group = (n, op) => ({ op, of: Array.from({ length: 8 }, (_, part) => ({ op: part % 2 ? 'gte' : 'lte', fact: ['chanceOnPlanDate', 'cost', 'overtimeDays', 'changeCount', 'evidenceAgeHours', 'chanceOnOriginalDate'][(n + part) % 6], value: (n * 7 + part) % 13 / 13 })) });
const big = [{ schemaVersion: POLICY_SCHEMA, id: 'org.big', version: '1.0.0', provenance: { source: 'organization', description: 'Largest.' },
  rules: Array.from({ length: LIMITS.rules - 8 - limitsPolicy(policy).rules.length }, (_, n) => ({ id: `org.r${n}`, title: `Rule ${n}`, stage: 'eligibility', priority: n, require: { op: 'any', of: [group(n, 'all'), group(n + 3, 'all'), group(n + 5, 'any')] }, evidence: ['changeCount'], failure: 'Not met.' })) }];
// Conditions that just fit the case limit and cannot end early, so the step limit must stop the work.
const hard = Array.from({ length: LIMITS.rules }, (_, n) => ({ id: `r${n}`, title: `Rule ${n}`, stage: 'eligibility', priority: 1, evidence: ['cost'], failure: 'x',
  require: { op: 'any', of: ['cost', 'overtimeDays', 'evidenceAgeHours'].map((fact) => ({ op: 'all', of: [{ op: 'gte', fact, value: 50 + n }, ...Array.from({ length: 4 }, (_, k) => ({ op: 'gte', fact, value: k + n / 100 })), { op: 'lt', fact, value: 50 + n + (fact === 'cost' ? 0.5 : 0) }] })) } }));
const workloads = { 'conflict check at its limit': [async () => ({ problems: [], report: findConflicts(hard) }), Math.max(5, runs / 20)], 'shipped rules, 13 plans': [review(13), runs], 'shipped rules, 56 plans': [review(56), runs], 'shipped rules, 1000 plans': [review(1000), Math.max(5, runs / 20)], '64 full rules, 56 plans': [review(56, big), Math.max(5, runs / 20)] };
for (const [name, [work, times]] of Object.entries(workloads)) {
  const taken = []; let result;
  for (let run = 0; run < times; run += 1) { const started = performance.now(); result = await work(); taken.push(performance.now() - started); }
  taken.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, medianMs: +taken[times >> 1].toFixed(2), p95Ms: +taken[Math.floor(times * 0.95)].toFixed(2), maxMs: +taken.at(-1).toFixed(2), problems: result.problems.length, conflicts: result.report.conflicts.length, undecided: result.report.undecided.length, bytes: JSON.stringify(result).length }));
}

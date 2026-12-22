// Local cost of KDPL and of the packed policy review. Usage: npm run benchmark:kdpl -- [runs]
// These are local timings: Forge has less memory and a slower processor. KDPL itself runs in the browser only.
import { compileKdpl, KDPL_LIMITS } from '../../../src/quant/runtime/kdpl.js';
import { packReview, unpackReview } from '../../../src/quant/runtime/policy-pack.js';
import { limitsPolicy, reviewPlans } from '../../../src/quant/runtime/policy-review.js';

const runs = Number(process.argv[2] ?? 200);
const policy = (rules) => `kdpl 1.0\npolicy bench.policy version 1.0.0 "Bench" {\n${rules.join('\n')}\n}`;
const rule = (n, body) => `rule r${n} "Rule ${n}" { require ${body} otherwise "Not met." }`;
const typical = policy([rule(1, 'chance.plan >= 80%'), rule(2, 'changes.count <= 3'), 'approval two "Two people" { when chance.plan < 90% require approvals.recorded >= 2 otherwise "Two." }']);
// The most rules, each with as many parts as the text limit leaves room for.
const full = policy(Array.from({ length: KDPL_LIMITS.rules }, (_, n) => rule(n, Array.from({ length: 3 }, (_, part) => `(${Array.from({ length: 5 }, (_, k) => `${['chance.plan', 'cost.total', 'changes.count'][(part + k) % 3]} ${k % 2 ? '<=' : '>='} ${(n + k + part) % 9}${(part + k) % 3 ? '' : '%'}`).join(' and ')})`).join(' or '))));
const hostile = { 'deep brackets': policy([rule(1, `${'('.repeat(15_000)}`)]), 'open quotes': '"'.repeat(KDPL_LIMITS.source - 1), 'many broken rules': policy(Array(1400).fill('rule r {')), 'five million characters': 'x'.repeat(5e6) };
const plan = (n) => ({ id: `p${n}`, intervention: { kind: 'reduce-duration', issueKey: `A-${n + 1}`, days: 1, rationale: 'x' }, outcome: { deadlineProbability: (n % 101) / 100 }, adjustedDeadlineProbability: (n % 101) / 100, originalDeadlineProbability: (n % 101) / 100, affectedIssues: [], overtimeDays: 0, costImpact: null, violations: [] });
const limits = { schemaVersion: '1.0.0', minDeadlineProbability: 0.8, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false };
const input = { plans: Array.from({ length: 55 }, (_, n) => plan(n)), policy: limits, gate: { unconfirmed: [] }, scope: Object.fromEntries(Array.from({ length: 55 }, (_, n) => [`A-${n + 1}`, 'unclassified'])), retrievalState: 'complete', live: true, ageHours: 0 };
const withDraft = (text) => ({ ...input, organization: [compileKdpl(text).policy] });
const review = await reviewPlans(input); const packed = packReview(review); const drafts = [withDraft(typical), withDraft(full)];
const work = { 'compile, 3 rules': () => compileKdpl(typical), [`compile, ${KDPL_LIMITS.rules} rules, ${full.length} characters`]: () => compileKdpl(full), ...Object.fromEntries(Object.entries(hostile).map(([name, text]) => [`refuse ${name}`, () => compileKdpl(text)])),
  'evaluate 55 plans, no draft': () => reviewPlans(input), 'evaluate 55 plans, 3-rule draft': () => reviewPlans(drafts[0]), 'evaluate 55 plans, full draft': () => reviewPlans(drafts[1]), 'pack 55 plans': () => packReview(review), 'unpack 55 plans': () => unpackReview(packed) };
console.log(JSON.stringify({ limitsPolicy: limitsPolicy(limits).rules.length, fullPolicyValid: compileKdpl(full).ok, longBytes: JSON.stringify(review).length, packedBytes: JSON.stringify(packed).length }));
for (const [name, run] of Object.entries(work)) {
  await run(); globalThis.gc?.(); const before = process.memoryUsage().heapUsed; const result = await run(); const heap = process.memoryUsage().heapUsed - before;
  const times = []; for (let n = 0; n < runs; n += 1) { const started = performance.now(); await run(); times.push(performance.now() - started); } times.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, medianMs: +times[runs >> 1].toFixed(3), p95Ms: +times[Math.floor(runs * 0.95)].toFixed(3), maxMs: +times.at(-1).toFixed(3), heapKb: Math.round(heap / 1024), refused: result?.ok === false ? result.diagnostics.length : undefined }));
}
console.log(JSON.stringify({ rssMb: Math.round(process.memoryUsage().rss / 1048576) }));

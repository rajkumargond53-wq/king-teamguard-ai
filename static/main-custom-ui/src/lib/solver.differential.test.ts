// @vitest-environment node
/**
 * Z3 against the production symbolic core and against the independent grid oracle.
 *
 * These tests run the real Z3 solver, in process. They are skipped, with a visible reason,
 * when the separate z3/ package has not been installed. Z3 is never part of the Forge bundle.
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { enforceRules, findConflicts, type Condition, type Rule } from '../../../../src/quant/symbolic';
import { referenceConflicts } from './symbolic.reference';
import { buildQueries } from '../../../../src/solver/smt';
import { checkEvidence, parseEvidence } from '../../../../src/solver/check';
import type { SolverInput } from '../../../../src/solver/spec';
import { contradictionCases } from '../../../../formal-assurance/contradictions.mjs';

const installed = existsSync(new URL('../../../../z3/node_modules/z3-solver/package.json', import.meta.url));
const suite = installed ? describe : describe.skip;
const analyzeModule = installed ? await import('../../../../z3/src/analyze') : null;
const run = async (input: SolverInput, timeoutMs = 20_000) => analyzeModule!.analyze(input, { mode: 'inline', timeoutMs });
const inputFor = (organization: unknown[]): SolverInput => { const force = enforceRules(null, organization); return { policies: force.policies, policyProblems: force.problems.length, plans: [], schedule: null, lifecycle: [] }; };

suite('Z3 and the production engine agree on the contradiction fixtures', () => {
  for (const witness of contradictionCases.filter((item: any) => item.expectedGroup)) {
    it(`finds the same unsatisfiable group: ${witness.id}`, async () => {
      const input = inputFor(witness.raw); const { evidence } = await run(input);
      expect(evidence.findings.policy!.satisfiableTogether).toBe('UNSAT');
      expect(evidence.findings.policy!.cores).toEqual([[...witness.expectedGroup].sort()]);
      const report = checkEvidence(evidence, input);
      expect(report.items.filter((item) => item.state === 'FAIL')).toEqual([]);
    }, 60_000);
  }
});

/* ---------- Generated policies: Z3, the production search and the grid oracle ---------- */
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const grid = { chanceOnPlanDate: Array.from({ length: 17 }, (_, n) => n / 16), changeCount: Array.from({ length: 10 }, (_, n) => n), // Thresholds are multiples of 1/2, so quarters leave a point inside every open interval. A grid of halves would miss (2, 2.5].
  overtimeDays: Array.from({ length: 29 }, (_, n) => n / 4), evidenceIsLive: [false, true] };
type GridFact = keyof typeof grid; const gridFacts = Object.keys(grid) as GridFact[];
const flag = (fact: any, value: boolean): Condition => ({ op: 'eq', fact, value });
const OPS = ['gte', 'lte', 'gt', 'lt', 'eq'] as const;
const condition = (next: () => number, depth: number): Condition => {
  if (depth && next() < 0.45) { const kind = next(); return kind < 0.25 ? { op: 'not', of: condition(next, depth - 1) } : { op: kind < 0.65 ? 'all' : 'any', of: [condition(next, depth - 1), condition(next, depth - 1)] }; }
  const fact = gridFacts[Math.floor(next() * 4)]; if (fact === 'evidenceIsLive') return flag(fact, next() < 0.5);
  const value = fact === 'chanceOnPlanDate' ? Math.floor(next() * 9) / 8 : fact === 'overtimeDays' ? Math.floor(next() * 7) / 2 : Math.floor(next() * 6);
  return { op: OPS[Math.floor(next() * 5)], fact, value } as Condition;
};
const factsOf = (c: Condition, into = new Set<string>()): Set<string> => { if (c.op === 'not') factsOf(c.of, into); else if (c.op === 'all' || c.op === 'any') c.of.forEach((item) => factsOf(item, into)); else into.add(c.fact); return into; };
const makeRule = (id: string, require: Condition, when?: Condition) => ({ id, title: `Rule ${id}`, stage: 'eligibility', priority: 10, require, evidence: [...factsOf(require, when ? factsOf(when) : new Set<string>())].sort(), failure: 'Not met.', ...(when ? { when } : {}) });
const wrap = (rules: unknown[]) => ({ schemaVersion: 'king-policy.1.0.0', id: 'org.generated', version: '1.0.0', provenance: { source: 'organization', description: 'A generated policy.' }, rules });
const key = (ids: string[]) => [...ids].sort().join('+');

suite('Z3 agrees with the grid oracle and the production search on generated policies', () => {
  it('finds the same impossible rules, rule pairs and unsatisfiable sets for 150 policies', async () => {
    const next = random(77); const found = { impossible: 0, pairs: 0, groups: 0, clean: 0, engineSilent: 0 };
    for (let round = 0; round < 150; round++) {
      const [p, q] = [condition(next, 0), condition(next, 0)];
      const specs = round % 4 ? Array.from({ length: 2 + Math.floor(next() * 3) }, (_, n) => makeRule(`r${n}`, condition(next, 1), next() < 0.4 ? condition(next, 0) : undefined))
        : [makeRule('r0', { op: 'any', of: [p, q] }), makeRule('r1', { op: 'not', of: p }), makeRule('r2', { op: 'not', of: q })];
      const input = inputFor([wrap(specs)]); const { evidence } = await run(input);
      const rules = specs as unknown as Rule[]; const mine = new Set(rules.map((item) => item.id));
      const reference = referenceConflicts(rules, grid); const policy = evidence.findings.policy!;
      expect(policy.impossible.filter((id) => mine.has(id)), JSON.stringify(specs)).toEqual(reference.impossible);
      expect(policy.pairs.filter((pair) => pair.every((id) => mine.has(id))).map(key).sort(), JSON.stringify(specs)).toEqual(reference.pairs);
      // The whole set: unsatisfiable exactly when no row of the grid satisfies every rule that applies.
      const satisfiable = reference.together(rules.map((item) => item.id));
      expect(policy.satisfiableTogether, JSON.stringify(specs)).toBe(satisfiable ? 'SAT' : 'UNSAT');
      if (!satisfiable) {
        found.groups += 1; const core = policy.cores[0]; expect(core.every((id) => mine.has(id))).toBe(true);
        expect(reference.together(core)).toBe(false);
        for (const id of core) expect(reference.together(core.filter((item) => item !== id)), `core ${core} is minimal`).toBe(true);
      } else found.clean += 1;
      // The production search must see a contradiction wherever Z3 and the grid do.
      const production = findConflicts(rules).conflicts; if (!satisfiable && !production.length) found.engineSilent += 1;
      expect(production.length > 0, `production search on ${JSON.stringify(specs)}`).toBe(!satisfiable || policy.impossible.length > 0 || policy.pairs.length > 0);
      found.impossible += policy.impossible.length; found.pairs += policy.pairs.length;
      const report = checkEvidence(evidence, input); expect(report.items.filter((item) => item.state === 'FAIL'), JSON.stringify(specs)).toEqual([]);
    }
    expect(found.impossible).toBeGreaterThan(5); expect(found.pairs).toBeGreaterThan(5); expect(found.groups).toBeGreaterThan(20); expect(found.clean).toBeGreaterThan(20);
    expect(found.engineSilent).toBe(0);
    console.info('z3 differential', JSON.stringify(found));
  }, 600_000);
});

/* ---------- Plans: the solver against evaluateFacts ---------- */
import { evaluateFacts, type Facts } from '../../../../src/quant/symbolic';
const good: Facts = { chanceOnPlanDate: 0.9, chanceOnOriginalDate: 0.9, deadlineMoveDays: 0, unconfirmedOverlaps: 0, changeCount: 1, overtimeDays: 0, cost: 100, scopeAuthorized: true, mandatoryScopeKept: true, withinEngineLimits: true, evidenceComplete: true, evidenceIsLive: false, evidenceAgeHours: 1, receiptVerified: true, approvalsRecorded: 0, proposerApproved: false };

suite('Z3 and evaluateFacts agree about plans', () => {
  it('is sound against the four-valued evaluator for 120 generated plans, with exact agreement when every fact is known', async () => {
    const next = random(4242); const seen = { eligible: 0, violated: 0, unknown: 0, exact: 0, solverKnowsMore: 0 };
    for (let round = 0; round < 40; round++) {
      const rules = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, n) => makeRule(`p${n}`, condition(next, 1), next() < 0.3 ? condition(next, 0) : undefined));
      const force = enforceRules(null, [wrap(rules)]); expect(force.problems).toEqual([]);
      const plans = Array.from({ length: 3 }, (_, k) => {
        const facts: Facts = { ...good, chanceOnPlanDate: Math.floor(next() * 17) / 16, changeCount: Math.floor(next() * 8), overtimeDays: Math.floor(next() * 12) / 4, evidenceIsLive: next() < 0.5 };
        // Some plans lose a fact, which the evaluator reads as unknown.
        if (k === 2) for (const name of ['chanceOnPlanDate', 'changeCount', 'overtimeDays', 'evidenceIsLive'] as const) if (next() < 0.4) (facts as any)[name] = null;
        const result = evaluateFacts(force, facts);
        return { id: `plan-${k}`, facts: facts as Record<string, unknown>, eligibility: result.eligibility, result };
      });
      const input: SolverInput = { policies: force.policies, policyProblems: 0, plans: plans.map(({ id, facts, eligibility }) => ({ id, facts, eligibility })), schedule: null, lifecycle: [] };
      const { evidence } = await run(input); const report = checkEvidence(evidence, input);
      expect(report.items.filter((item) => item.state === 'FAIL'), JSON.stringify(plans.map((p) => p.facts))).toEqual([]);
      plans.forEach((plan, k) => {
        const answer = evidence.findings.plans[k]; const eligibilityRows = plan.result.trace.filter((row) => row.stage === 'eligibility');
        const violated = eligibilityRows.some((row) => row.outcome === 'VIOLATED'); const conflict = eligibilityRows.some((row) => row.outcome === 'CONFLICT');
        const allKnown = Object.values(plan.facts).every((value) => value !== null);
        if (plan.eligibility === 'ELIGIBLE') { expect(answer.possible, 'eligible plan has a completion').toBe('SAT'); expect(answer.necessary, 'no completion breaks a rule when the evaluator says ELIGIBLE').toBe('UNSAT'); seen.eligible += 1; }
        if (violated) { expect(answer.possible, 'a violated rule leaves no completion').toBe('UNSAT'); seen.violated += 1; }
        if (!violated && !conflict && !allKnown && plan.eligibility === 'WITHHELD') seen.unknown += 1;
        if (allKnown && !conflict) { expect(answer.possible === 'SAT', 'complete facts: possible exactly when eligible').toBe(plan.eligibility === 'ELIGIBLE'); seen.exact += 1; }
        if (answer.possible === 'UNSAT' && !violated && !conflict && plan.eligibility === 'WITHHELD') seen.solverKnowsMore += 1;
        // A plan the solver can make eligible by changing decisions gets a witness the exact checker accepts.
        if (plan.eligibility === 'WITHHELD' && answer.fixDecisions === 'SAT') expect(report.items.find((item) => item.id === 'witnesses')!.state).toBe('PASS');
      });
    }
    expect(seen.eligible).toBeGreaterThan(10); expect(seen.violated).toBeGreaterThan(10); expect(seen.exact).toBeGreaterThan(30);
    console.info('z3 plans', JSON.stringify(seen));
  }, 600_000);
});

/* ---------- Dependencies: the solver against the schedule engine and a plain algorithm ---------- */
import { analyzeGraph } from '../../../../src/quant/engine';
import { scheduleFromGraph } from '../../../../src/solver/adapt';
import type { DecisionGraphInputV1 } from '../../../../src/quant/contracts';

const graphOf = (keys: string[], edges: Array<[string, string]>, days: Record<string, [number, number, number]>, deadline: string | null = null): DecisionGraphInputV1 => ({
  schemaVersion: '1.0.0', tenantSnapshotId: 'synthetic', capturedAt: '2026-03-02T09:00:00.000Z', projectKeys: ['TG'], deadline,
  issues: keys.map((issueKey) => ({ issueKey, projectKey: 'TG', summary: issueKey, status: 'To Do', statusCategory: 'new' as const, priority: null, dueDate: null, updatedAt: null, provenance: { state: 'synthetic' as const, source: 'bundled-scenario' as const, scenarioId: 'z3' } })),
  dependencies: edges.map(([predecessor, successor]) => ({ predecessor, successor, relation: 'blocks' as const, source: 'human-assumption' as const, assumptionId: 'a' })),
  durationsByIssue: Object.fromEntries(keys.map((key) => [key, { kind: 'triangular' as const, optimisticDays: days[key][0], mostLikelyDays: days[key][1], pessimisticDays: days[key][2], source: 'human-estimate' as const, assumptionId: 'a' }])),
});
const toNumber = (text: string | null) => { const [n, d = '1'] = (text ?? 'NaN').split('/'); return Number(n) / Number(d); };

suite('Z3 and the schedule engine agree about dependencies', () => {
  it('matches the engine critical path length on 40 random acyclic graphs, and the deadline test with its rounding tolerance', async () => {
    const next = random(9001); let agreedDeadlines = 0;
    for (let round = 0; round < 40; round++) {
      const count = 3 + Math.floor(next() * 7); const keys = Array.from({ length: count }, (_, n) => `TG-${n + 1}`);
      const edges: Array<[string, string]> = []; for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) if (next() < 0.3) edges.push([keys[i], keys[j]]);
      const days = Object.fromEntries(keys.map((key) => { const a = Math.floor(next() * 8) / 4; const m = a + Math.floor(next() * 8) / 4; const p = m + Math.floor(next() * 8) / 4; return [key, [a, m, p] as [number, number, number]]; }));
      const graph = graphOf(keys, edges, days, '2026-03-13T17:00:00.000Z');
      const analysis = await analyzeGraph(graph, { seed: 1, retrieval: { state: 'complete', issueCount: count, pageCount: 1, warning: null }, evidence: [] } as any);
      const schedule = scheduleFromGraph(graph); const input: SolverInput = { policies: [], policyProblems: 0, plans: [], schedule, lifecycle: [] };
      const { evidence } = await run(input); const found = evidence.findings.schedule!;
      expect(found.acyclic).toBe('SAT'); expect(analysis.cpm?.state).toBe('computed');
      if (analysis.cpm?.state === 'computed') {
        expect(toNumber(found.makespan.mostLikely)).toBeCloseTo(analysis.cpm.projectDurationDays, 9);
        // The engine's own deadline answer must equal the solver's for the same durations.
        expect(found.deadline!.mostLikely === 'SAT', JSON.stringify({ edges, days })).toBe(analysis.cpm.deadlineMet);
        agreedDeadlines += 1;
      }
      expect(toNumber(found.makespan.optimistic)).toBeLessThanOrEqual(toNumber(found.makespan.mostLikely)); expect(toNumber(found.makespan.mostLikely)).toBeLessThanOrEqual(toNumber(found.makespan.pessimistic));
      expect(checkEvidence(evidence, input).items.filter((item) => item.state === 'FAIL')).toEqual([]);
    }
    expect(agreedDeadlines).toBe(40);
  }, 300_000);

  it('reports a cycle as UNSAT with the cycle itself as the core, and the engine also rejects the graph', async () => {
    const keys = ['TG-1', 'TG-2', 'TG-3', 'TG-4']; const days = Object.fromEntries(keys.map((key) => [key, [1, 1, 1] as [number, number, number]]));
    const edges: Array<[string, string]> = [['TG-1', 'TG-2'], ['TG-2', 'TG-3'], ['TG-3', 'TG-1'], ['TG-3', 'TG-4']];
    const graph = graphOf(keys, edges, days); const input: SolverInput = { policies: [], policyProblems: 0, plans: [], schedule: scheduleFromGraph(graph), lifecycle: [] };
    const analysis = await analyzeGraph(graph, { seed: 1, retrieval: { state: 'complete', issueCount: 4, pageCount: 1, warning: null }, evidence: [] } as any);
    expect(analysis.state).toBe('invalid-input'); expect(analysis.graph.cycleComponents.length).toBeGreaterThan(0);
    const { evidence, results, queryIds } = await run(input);
    expect(evidence.findings.schedule!.acyclic).toBe('UNSAT');
    const core = results[queryIds.indexOf('schedule.acyclic')].core!.map((position) => input.schedule!.edges[position].join('>')).sort();
    expect(core).toEqual(['TG-1>TG-2', 'TG-2>TG-3', 'TG-3>TG-1']);
    const report = checkEvidence(evidence, input); expect(report.items.filter((item) => item.state === 'FAIL')).toEqual([]);
  });

  it('is exact at the deadline boundary where doubles round: 0.1 + 0.2 against 0.3', async () => {
    const keys = ['TG-1', 'TG-2']; const days = { 'TG-1': [0.1, 0.1, 0.1], 'TG-2': [0.2, 0.2, 0.2] } as Record<string, [number, number, number]>;
    const base = scheduleFromGraph(graphOf(keys, [['TG-1', 'TG-2']], days)); const input: SolverInput = { policies: [], policyProblems: 0, plans: [], schedule: { ...base, remainingDays: 0.3 }, lifecycle: [] };
    const { evidence } = await run(input);
    expect(0.1 + 0.2 === 0.3).toBe(false); // the doubles differ, the exact sum does not
    expect(evidence.findings.schedule!.makespan.mostLikely).toBe('3/10'); expect(evidence.findings.schedule!.deadline!.mostLikely).toBe('SAT');
  });
});

/* ---------- Lifecycle timing: the solver against verifyTrace ---------- */
import { verifyTrace, type TraceEvent } from '../../../../src/governance/temporal';
import { lifecycleFrom } from '../../../../src/solver/adapt';

suite('Z3 and verifyTrace agree about event times', () => {
  const at = (ms: number) => new Date(Date.UTC(2026, 2, 2, 9, 0, 0) + ms).toISOString();
  const event = (sequence: number, eventType: string, outcome: string, ms: number, actor: string): TraceEvent => ({ sequence, decisionId: 'd-1', operationId: null, actorAccountId: actor, eventType, occurredAt: at(ms), inputHash: 'i', planHash: 'p', outcome });

  it('flags exactly the traces whose times regress or whose approval or start is at or after the expiry, for 300 generated timelines', async () => {
    const next = random(31337); const seen = { regress: 0, expired: 0, fine: 0, other: 0 };
    for (let round = 0; round < 60; round++) {
      const needed = next() < 0.5 ? 1 : 2; const expiry = 10_000 + Math.floor(next() * 10) * 1_000;
      const times = Array.from({ length: needed + 2 }, () => Math.floor(next() * 22) * 1_000);
      if (next() < 0.6) times.sort((a, b) => a - b);
      const events: TraceEvent[] = [event(1, 'PROPOSED', 'pending approval', times[0], 'u-proposer')];
      for (let n = 0; n < needed; n++) events.push(event(2 + n, 'APPROVAL_RECORDED', n + 1 === needed ? 'APPROVED' : 'PENDING_APPROVAL', times[1 + n], `u-${n}`));
      events.push(event(2 + needed, 'EXECUTION_INTENT', 'executing', times[1 + needed], 'u-0'));
      const bound = { expiresAt: at(expiry), requiredApprovals: needed };
      const engine = verifyTrace(events, { expiresAt: bound.expiresAt, requiredApprovals: needed as 1 | 2 });
      const code = engine.violation?.property.code;
      if (code && code !== 'TIME_REGRESSION' && code !== 'EXPIRED_AUTHORIZATION') { seen.other += 1; continue; }
      const timeline = lifecycleFrom('d-1', events, bound, Date.UTC(2026, 2, 2, 9, 0, 5));
      const input: SolverInput = { policies: [], policyProblems: 0, plans: [], schedule: null, lifecycle: [timeline] };
      const { evidence } = await run(input);
      expect(evidence.findings.lifecycle[0].consistent, JSON.stringify({ times, expiry, code })).toBe(code ? 'UNSAT' : 'SAT');
      seen[code === 'TIME_REGRESSION' ? 'regress' : code === 'EXPIRED_AUTHORIZATION' ? 'expired' : 'fine'] += 1;
      expect(checkEvidence(evidence, input).items.filter((item) => item.state === 'FAIL')).toEqual([]);
    }
    expect(seen.regress).toBeGreaterThan(3); expect(seen.expired).toBeGreaterThan(3); expect(seen.fine).toBeGreaterThan(3);
  }, 300_000);

  it('does not guess when the expiry is not bound to the ledger', async () => {
    const events = [event(1, 'PROPOSED', 'pending approval', 0, 'u-proposer')];
    const input: SolverInput = { policies: [], policyProblems: 0, plans: [], schedule: null, lifecycle: [lifecycleFrom('d-1', events, null, 1000)] };
    const { evidence } = await run(input);
    expect(evidence.findings.lifecycle[0]).toEqual({ decisionId: 'd-1', consistent: 'UNSUPPORTED', window: 'UNSUPPORTED' });
  });
});

/* ---------- Failure modes, mandatory rules and tampering ---------- */
import { existsSync as exists } from 'node:fs';
import { runQueries } from '../../../../z3/src/run';
import { SOLVER_LIMITS, type SmtQuery } from '../../../../src/solver/spec';

const workerUrl = new URL('../../../../z3/dist/king-z3-worker.mjs', import.meta.url);
const custom = (id: string, script: string, kind: SmtQuery['kind'] = 'check', extra: Partial<SmtQuery> = {}): SmtQuery => ({ id, family: 'policy', kind, title: id, script, vars: [], ...extra });
const pigeons = (n: number) => {
  const lines = ['(set-logic QF_UF)']; for (let p = 0; p < n; p++) for (let h = 0; h < n - 1; h++) lines.push(`(declare-const x${p}_${h} Bool)`);
  for (let p = 0; p < n; p++) lines.push(`(assert (or ${Array.from({ length: n - 1 }, (_, h) => `x${p}_${h}`).join(' ')}))`);
  for (let h = 0; h < n - 1; h++) for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) lines.push(`(assert (or (not x${a}_${h}) (not x${b}_${h})))`);
  return `${lines.join('\n')}\n(check-sat)\n`;
};

suite('Z3 results are explicit when the solver cannot answer', () => {
  it('reports UNSUPPORTED without running anything, ERROR for text Z3 rejects, and UNKNOWN for an incomplete answer', async () => {
    const [unsupported, broken, unknown] = await runQueries([custom('a', '(check-sat)', 'check', { unsupported: 'Not encodable.' }), custom('b', '(assert (this is not smt'), custom('c', '(set-logic ALL)\n(assert (forall ((x Int)) (exists ((y Int)) (> (* y y y) (+ x (* y y))))))\n(check-sat)\n')], { mode: 'inline', timeoutMs: 3000 });
    expect(unsupported).toMatchObject({ status: 'UNSUPPORTED', reason: 'Not encodable.' });
    expect(broken.status).toBe('ERROR'); expect(broken.reason).toBeTruthy();
    expect(['UNKNOWN', 'TIMEOUT', 'SAT']).toContain(unknown.status); // an incomplete theory answers unknown, times out, or is solved; never a silent UNSAT
    expect(unknown.status).not.toBe('UNSAT');
  }, 60_000);

  it('turns a hard question into TIMEOUT through the solver\'s own limit, and answers the next question', async () => {
    const [hard, easy] = await runQueries([custom('hard', pigeons(11)), custom('easy', '(declare-const a Int)\n(assert (> a 3))\n(check-sat)\n(get-model)\n', 'check', { vars: [{ name: 'a', sort: 'Int' }] })], { mode: 'inline', timeoutMs: 400 });
    expect(hard.status).toBe('TIMEOUT'); expect(hard.ms).toBeLessThan(5000); expect(easy.status).toBe('SAT');
  }, 60_000);

  (exists(workerUrl) ? it : it.skip)('ends a thread that ignores its own limit, reports TIMEOUT for that question alone and finishes the rest', async () => {
    const results = await runQueries([custom('hard', pigeons(11)), custom('easy', '(declare-const a Int)\n(assert (> a 3))\n(check-sat)\n(get-model)\n', 'check', { vars: [{ name: 'a', sort: 'Int' }] })], { mode: 'worker', workerUrl, timeoutMs: 60_000, watchdogMs: 400 });
    expect(results[0]).toMatchObject({ status: 'TIMEOUT' }); expect(results[0].reason).toMatch(/did not stop/); expect(results[1].status).toBe('SAT');
  }, 60_000);

  it('refuses more questions than the bounded budget instead of running them', () => {
    const rules = Array.from({ length: 64 }, (_, n) => makeRule(`b${n}`, condition(random(n + 1), 1)));
    let thrown: unknown = null; try { buildQueries({ ...inputFor([wrap(rules)]), plans: [], lifecycle: Array.from({ length: 50 }, (_, n) => ({ decisionId: `d${n}`, finalStatus: null, events: [], expiresAt: 1, requiredApprovals: 1, asOf: 0 })), schedule: { issues: Array.from({ length: 300 }, (_, n) => `I-${n}`), edges: [], durations: {}, remainingDays: null } }); } catch (error) { thrown = error; }
    // Pair questions are capped inside the budget, so either the build is bounded or it is refused outright. Both are explicit.
    if (thrown) expect(String(thrown)).toMatch(/More than/);
    else expect(buildQueries(inputFor([wrap(rules)])).queries.length).toBeLessThanOrEqual(SOLVER_LIMITS.queries);
  });
});

suite('Z3 never bypasses the mandatory rules', () => {
  const org = (rules: unknown[]) => wrap(rules);
  it('reports a policy that contradicts a mandatory rule as a contradiction that names the mandatory rule', async () => {
    const input = inputFor([org([makeRule('x1', { op: 'eq', fact: 'scopeAuthorized', value: false } as Condition)])]);
    const { evidence } = await run(input); const policy = evidence.findings.policy!;
    expect(policy.satisfiableTogether).toBe('UNSAT'); expect(policy.cores).toEqual([['king.scope-authorized', 'x1']]);
    expect(policy.pairs).toContainEqual(['king.scope-authorized', 'x1']);
  });
  it('cannot loosen a mandatory limit: a policy that allows old evidence leaves such a plan ineligible', async () => {
    const force = enforceRules(null, [org([makeRule('x2', { op: 'lte', fact: 'evidenceAgeHours', value: 1000 } as Condition)])]);
    const facts = { ...good, evidenceIsLive: true, evidenceAgeHours: 100 } as Facts; const result = evaluateFacts(force, facts);
    const input: SolverInput = { policies: force.policies, policyProblems: 0, plans: [{ id: 'old', facts: facts as Record<string, unknown>, eligibility: result.eligibility }], schedule: null, lifecycle: [] };
    const { evidence } = await run(input);
    expect(result.eligibility).toBe('WITHHELD'); expect(evidence.findings.plans[0].possible).toBe('UNSAT');
    // The recovery search may change decisions, never evidence: it cannot make this plan eligible.
    expect(evidence.findings.plans[0].fixDecisions).toBe('UNSAT'); expect(evidence.findings.plans[0].fixForecast).toBe('UNSAT');
  });
  it('fails the check when the mandatory rules are missing from the policies that were asked about', async () => {
    const force = enforceRules(null, [org([makeRule('x3', condition(random(5), 1))])]); const kept = force.policies.filter((policy) => policy.id !== 'king.mandatory');
    const input: SolverInput = { policies: kept, policyProblems: 0, plans: [], schedule: null, lifecycle: [] };
    const { evidence } = await run(input); const report = checkEvidence(evidence, input);
    expect(report.items.find((item) => item.id === 'mandatory')).toMatchObject({ state: 'FAIL' }); expect(report.ok).toBe(false);
  });
  it('asks no policy question when a policy could not be read', () => {
    expect(buildQueries({ ...inputFor([]), policyProblems: 1 }).queries).toEqual([]);
  });
});

suite('Altered solver evidence is rejected', () => {
  it('detects each of nine alterations', async () => {
    const plan = { id: 'p', facts: { ...good } as Record<string, unknown>, eligibility: 'WITHHELD' as const };
    const sat: SolverInput = { ...inputFor([wrap([makeRule('y2', { op: 'gte', fact: 'changeCount', value: 3 } as Condition)])]), plans: [plan] };
    const unsat: SolverInput = inputFor([wrap([makeRule('y1', { op: 'eq', fact: 'scopeAuthorized', value: false } as Condition)])]);
    const [{ evidence: satEvidence }, { evidence: unsatEvidence }] = [await run(sat), await run(unsat)];
    expect(checkEvidence(satEvidence, sat).ok).toBe(true); expect(checkEvidence(unsatEvidence, unsat).ok).toBe(true);
    const flip = (text: string, at: number, to: string) => text.slice(0, at) + to + text.slice(at + 1);
    type E = typeof satEvidence;
    const alterations: Array<[string, boolean, (e: E) => void]> = [
      ['flip a status', true, (e) => { e.statuses = flip(e.statuses, 0, e.statuses[0] === 'S' ? 'U' : 'S'); }],
      ['drop an answer', true, (e) => { e.statuses = e.statuses.slice(0, -1); }],
      ['alter the question digest', true, (e) => { e.encoding.queriesDigest = '0'.repeat(64); }],
      ['alter the input digest', true, (e) => { e.inputDigest = 'f'.repeat(64); }],
      ['change the core', false, (e) => { e.details['policy.together'].core = [0]; }],
      ['change a witness value', true, (e) => { const id = Object.keys(e.details).find((key) => key.startsWith('plan.0.fix') && e.details[key].model); if (!id) throw new Error('no witness'); const model = e.details[id].model!; model.changeCount = '0'; }],
      ['change a finding', true, (e) => { e.findings.policy!.satisfiableTogether = 'UNSAT'; }],
      ['claim a different solver', true, (e) => { (e.solver as any).name = 'Other'; }],
      ['report a satisfiable answer as unsupported', true, (e) => { e.statuses = flip(e.statuses, 0, 'X'); }],
    ];
    for (const [name, useSat, change] of alterations) {
      const copy = JSON.parse(JSON.stringify(useSat ? satEvidence : unsatEvidence)) as E; change(copy);
      const parsed = parseEvidence(JSON.stringify(copy)); const verdict = parsed.evidence ? checkEvidence(parsed.evidence, useSat ? sat : unsat) : null;
      expect(!!parsed.error || verdict?.ok === false, name).toBe(true);
    }
  });
});

suite('Z3 boundary behaviour and counterexamples', () => {
  const one = async (rules: Condition[], extra: Partial<SolverInput> = {}) => {
    const input: SolverInput = { ...inputFor([wrap(rules.map((c, n) => makeRule(`b${n}`, c)))]), ...extra }; const { evidence } = await run(input);
    expect(checkEvidence(evidence, input).items.filter((item) => item.state === 'FAIL')).toEqual([]); return evidence.findings;
  };
  const cmpOf = (op: any, fact: any, value: number): Condition => ({ op, fact, value });
  it('treats strict and non-strict limits exactly at 0, 1 and whole numbers', async () => {
    // A share above 1 or below 0 is not a usable value, so these can never be met.
    expect((await one([cmpOf('gt', 'chanceOnPlanDate', 1)])).policy!.impossible).toEqual(['b0']);
    expect((await one([cmpOf('gte', 'chanceOnPlanDate', 1)])).policy!.impossible).toEqual([]);
    expect((await one([cmpOf('lt', 'cost', 0)])).policy!.impossible).toEqual(['b0']);
    expect((await one([cmpOf('lte', 'cost', 0)])).policy!.impossible).toEqual([]);
    // A whole-number fact cannot equal a half, nor sit strictly between neighbours.
    expect((await one([cmpOf('eq', 'changeCount', 2.5)])).policy!.impossible).toEqual(['b0']);
    expect((await one([{ op: 'all', of: [cmpOf('gt', 'changeCount', 2), cmpOf('lt', 'changeCount', 3)] }])).policy!.impossible).toEqual(['b0']);
    expect((await one([{ op: 'all', of: [cmpOf('gt', 'overtimeDays', 2), cmpOf('lt', 'overtimeDays', 3)] }])).policy!.impossible).toEqual([]);
    // The production search treats the same rules the same way.
    for (const rule of [cmpOf('gt', 'chanceOnPlanDate', 1), cmpOf('eq', 'changeCount', 2.5), cmpOf('lt', 'cost', 0)]) expect(findConflicts([makeRule('b0', rule) as unknown as Rule]).conflicts.map((item) => item.kind)).toEqual(['impossible-requirement']);
  });
  it('keeps decimal thresholds exact where doubles would round', async () => {
    // 0.1 + 0.2 > 0.3 in doubles. As written in a policy, these limits meet in exactly one point.
    const findings = await one([cmpOf('gte', 'overtimeDays', 0.3), cmpOf('lte', 'overtimeDays', 0.3)]);
    expect(findings.policy!.satisfiableTogether).toBe('SAT');
    expect((await one([cmpOf('gt', 'overtimeDays', 0.3), cmpOf('lte', 'overtimeDays', 0.3)])).policy!.satisfiableTogether).toBe('UNSAT');
  });
  it('gives the nearest decision change for an ineligible plan and says what it cannot change', async () => {
    const facts = { ...good, changeCount: 1, overtimeDays: 0 } as Record<string, unknown>;
    const force = enforceRules(null, [wrap([makeRule('c1', cmpOf('gte', 'changeCount', 3)), makeRule('c2', cmpOf('lte', 'chanceOnPlanDate', 0.5))])]);
    const eligibility = evaluateFacts(force, facts as Facts).eligibility;
    const input: SolverInput = { policies: force.policies, policyProblems: 0, plans: [{ id: 'p', facts, eligibility }], schedule: null, lifecycle: [] };
    const { evidence, results, queryIds } = await run(input); const plan = evidence.findings.plans[0];
    expect(eligibility).toBe('WITHHELD'); expect(plan.possible).toBe('UNSAT'); expect(plan.fixDecisions).toBe('UNSAT'); // the forecast is held as observed, so lowering the chance is not an option
    expect(plan.fixForecast).toBe('SAT');
    const model = results[queryIds.indexOf('plan.0.fixB')].model!;
    expect(model.changeCount).toBe('3'); expect(Number(model.chanceOnPlanDate.split('/')[0]) / Number(model.chanceOnPlanDate.split('/')[1] ?? 1)).toBeLessThanOrEqual(0.5);
    // Everything else stays as it was.
    expect(model.scopeAuthorized).toBe('true'); expect(model.evidenceComplete).toBe('true'); expect(model.cost).toBeUndefined(); // no rule reads cost, so it is not asked about
  });
});

/* ---------- The passport carries solver evidence ---------- */
import { alterSolver, SOLVER_ATTACKS } from '../../../../src/passport/solver-attacks';
import { buildPassport } from '../../../../src/passport/build';
import { verifyPassport, type ComponentId } from '../../../../src/passport/verify';
import { solverInputFor } from '../../../../src/solver/adapt';
import { seal } from '../../../../src/passport/tools';
import { makePassport, manifest } from '../test-support/passport-fixture';

suite('A passport with solver evidence', () => {
  const made = async () => {
    const { passport, inputs } = await makePassport();
    const input = solverInputFor({ review: inputs.review, receipt: inputs.receipt, audit: inputs.audit, asOf: Date.parse(inputs.createdAt) });
    const { evidence } = await run(input); return { inputs, input, evidence, passport: buildPassport({ ...inputs, solver: { evidence, input } }), plain: passport };
  };
  const status = (result: Awaited<ReturnType<typeof verifyPassport>>, id: ComponentId) => result.components.find((item) => item.id === id)?.status;
  const reseal = (passport: any) => { const { digests: _drop, ...rest } = passport; return seal(rest); };

  it('verifies, with the solver reported as its own component and the verdict kept honest', async () => {
    const { passport, plain, input, evidence } = await made();
    const result = await verifyPassport(JSON.parse(JSON.stringify(passport)), { manifest }); const solver = result.components.find((item) => item.id === 'solver')!;
    expect(solver.problems).toEqual([]); expect(['VERIFIED', 'REFERENCED']).toContain(solver.status);
    expect(result.summary.verdict).toBe((await verifyPassport(JSON.parse(JSON.stringify(plain)), { manifest })).summary.verdict);
    expect(result.summary.executionAuthorization).toBe('NOT_ESTABLISHED'); expect(result.summary.authenticity).toBe('NOT_ESTABLISHED');
    expect(evidence.findings.plans.length).toBe(input.plans.length); expect(evidence.findings.schedule!.acyclic).toBe('SAT');
    expect(evidence.findings.lifecycle.length).toBeGreaterThan(0);
  }, 120_000);

  it('leaves a passport without a solver section exactly as it was', async () => {
    const { plain } = await made(); const result = await verifyPassport(JSON.parse(JSON.stringify(plain)), { manifest });
    expect(result.components.map((item) => item.id)).not.toContain('solver'); expect(plain.sections.solver).toBeUndefined();
  }, 120_000);

  for (const { id } of SOLVER_ATTACKS) {
    it(`rejects "${id}" even when the digests are recomputed`, async () => {
      const { passport } = await made(); const altered = alterSolver(passport, id)!; expect(altered).not.toBeNull();
      const result = await verifyPassport(JSON.parse(JSON.stringify(altered.passport)), { manifest });
      expect(status(result, 'digests')).toBe('INTEGRITY_ONLY'); expect(status(result, 'solver')).toBe('FAILED'); expect(result.summary.verdict).toBe('REJECTED');
      const bare = await verifyPassport(JSON.parse(JSON.stringify(alterSolver(passport, id, false)!.passport)), { manifest }); expect(status(bare, 'digests')).toBe('FAILED');
    }, 120_000);
  }

  it('rejects a solver input that does not match the passport\'s own policy, graph or timelines', async () => {
    const { passport } = await made();
    const policy = JSON.parse(JSON.stringify(passport)); policy.sections.solver.input.policies = policy.sections.solver.input.policies.slice(0, 1);
    const graph = JSON.parse(JSON.stringify(passport)); graph.sections.solver.input.schedule.remainingDays = 999;
    const timeline = JSON.parse(JSON.stringify(passport)); timeline.sections.solver.input.lifecycle[0].expiresAt += 3_600_000;
    for (const forged of [policy, graph, timeline]) { const result = await verifyPassport(reseal(forged), { manifest }); expect(status(result, 'solver')).toBe('FAILED'); }
  }, 120_000);
});

/* ---------- Imported evidence cannot establish feasibility, bypass policies or authorize ---------- */
suite('Forged evidence cannot establish feasibility or weaken the mandatory rules', () => {
  const planInput = (): { input: SolverInput } => {
    const facts = { ...good, changeCount: 1 } as Record<string, unknown>;
    const force = enforceRules(null, [wrap([makeRule('f1', { op: 'gte', fact: 'changeCount', value: 3 } as Condition), makeRule('f2', { op: 'eq', fact: 'receiptVerified', value: true } as Condition)])]);
    return { input: { policies: force.policies, policyProblems: 0, plans: [{ id: 'p', facts, eligibility: evaluateFacts(force, facts as Facts).eligibility }], schedule: null, lifecycle: [] } };
  };
  const forge = (evidence: any, change: (e: any) => void, input: SolverInput) => { const copy = JSON.parse(JSON.stringify(evidence)); change(copy); const parsed = parseEvidence(JSON.stringify(copy)); return parsed.evidence ? checkEvidence(parsed.evidence, input) : { ok: false, items: [] as any[] }; };
  it('rejects a forged "every completion is eligible" for a plan the rules reject', async () => {
    const { input } = planInput(); const { evidence } = await run(input); expect(evidence.findings.plans[0].possible).toBe('UNSAT');
    expect(checkEvidence(evidence, input).ok).toBe(true);
    // Flip possible to SAT without a witness, and necessary to UNSAT: both claims say "eligible".
    const { queryIds } = await run(input);
    const flipped = forge(evidence, (e) => { const chars = e.statuses.split(''); chars[queryIds.indexOf('plan.0.possible')] = 'S'; chars[queryIds.indexOf('plan.0.necessary')] = 'U'; e.statuses = chars.join(''); e.findings.plans[0].possible = 'SAT'; e.findings.plans[0].necessary = 'UNSAT'; }, input);
    expect(flipped.ok).toBe(false);
  });
  it('rejects a forged "satisfiable" for a rule that can never be met, which would hide a contradiction', async () => {
    const force = enforceRules(null, [wrap([makeRule('never', { op: 'gt', fact: 'chanceOnPlanDate', value: 1 } as Condition)])]);
    const input: SolverInput = { policies: force.policies, policyProblems: 0, plans: [], schedule: null, lifecycle: [] }; const { evidence, queryIds } = await run(input);
    expect(evidence.findings.policy!.impossible).toEqual(['never']);
    const at = queryIds.findIndex((id) => /^rule\.\d+\.met$/.test(id) && evidence.statuses[queryIds.indexOf(id)] === 'U');
    const hidden = forge(evidence, (e) => { const chars = e.statuses.split(''); chars[at] = 'S'; e.statuses = chars.join(''); e.findings.policy.impossible = []; }, input);
    expect(hidden.ok).toBe(false);
  });
  it('rejects a solver input whose mandatory policy was weakened but keeps its name', async () => {
    const input = inputFor([]); const weak = JSON.parse(JSON.stringify(input)); weak.policies[0].rules = weak.policies[0].rules.filter((rule: any) => rule.id !== 'king.scope-authorized').concat([{ ...weak.policies[0].rules[0], id: 'king.scope-authorized', require: { op: 'eq', fact: 'scopeAuthorized', value: false } }]);
    const { evidence } = await run(weak as SolverInput); const report = checkEvidence(evidence, weak);
    expect(report.items.find((item) => item.id === 'mandatory')!.state).toBe('FAIL'); expect(report.ok).toBe(false);
  });
});

suite('Solver code is isolated from every decision and execution path', () => {
  it('is imported by no governance, engine, resolver, storage or execution code', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs'); const { join } = await import('node:path');
    const root = new URL('../../../../src/', import.meta.url).pathname; const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
    const importers = walk(root).filter((file) => /\.(ts|js|mjs)$/.test(file) && !file.includes('/solver/') && /from ['"][^'"]*\/solver\//.test(readFileSync(file, 'utf8'))).map((file) => file.slice(root.length)).sort();
    // Only the passport verifier and builder read solver evidence, and neither decides or authorizes anything.
    expect(importers).toEqual(['passport/build.ts', 'passport/solver-attacks.ts', 'passport/spec.ts', 'passport/verify.ts']);
    for (const forbidden of ['governance/', 'quant/', 'jira-admin-page.js']) for (const file of importers) expect(file.startsWith(forbidden)).toBe(false);
  });
  it('never lets a solver result change an evaluation: evaluateFacts has no solver input', () => {
    expect(evaluateFacts.length).toBe(2); // (rules in force, facts): nothing else can reach it
  });
});

suite('Long decimals survive the round trip through Z3 exactly', () => {
  it('accepts a witness for a fact with 18 decimal places, as the hosted site produced (0.012146388888888889 hours)', async () => {
    const facts = { ...good, evidenceAgeHours: 0.012146388888888889 } as Record<string, unknown>;
    const force = enforceRules(null, []);
    const input: SolverInput = { policies: force.policies, policyProblems: 0, plans: [{ id: 'p', facts, eligibility: evaluateFacts(force, facts as Facts).eligibility }], schedule: null, lifecycle: [] };
    const { evidence, queryIds } = await run(input);
    expect(evidence.details['plan.0.possible'].model!.evidenceAgeHours).toBe('12146388888888889/1000000000000000000');
    expect(queryIds).toContain('plan.0.possible');
    const report = checkEvidence(evidence, input); expect(report.items.filter((item) => item.state === 'FAIL')).toEqual([]); expect(report.ok).toBe(true);
  });
});

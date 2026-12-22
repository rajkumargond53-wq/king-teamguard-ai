import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { LIFECYCLE, TEMPORAL_PROPERTIES, verifyAuditTraces, verifyTrace, type TraceEvent } from '../../../src/governance/temporal';
import { checkProperty, emptinessByClosure, validateLasso, violatesAlwaysNot, violatesResponse } from '../../../formal-assurance/temporal/buchi';
import { PROPERTIES, runAllProperties, runRandomReference, runTableMutants } from '../../../formal-assurance/temporal/properties';
import { absKey, buildSystem, type Abs, type SystemOptions } from '../../../formal-assurance/temporal/system';

// Event builders. The hash and time fields are fixed so that a test changes only what it means to change.
const H = 'a'.repeat(64);
const T0 = Date.parse('2030-01-01T00:00:00Z');
// Times are assigned by position, one second apart, unless a test sets one.
const ev = (eventType: string, outcome: string, actor: string | null, extra: Partial<TraceEvent> = {}): TraceEvent => ({
  sequence: 0, decisionId: 'd1', operationId: null, actorAccountId: actor, eventType, occurredAt: '', inputHash: H, planHash: H, outcome, ...extra,
});
const timed = (list: TraceEvent[]) => list.map((e, i) => ({ ...e, occurredAt: e.occurredAt || new Date(T0 + (i + 1) * 1000).toISOString() }));
const decision = (...rest: TraceEvent[]) => timed([ev('PROPOSED', 'pending approval', 'p'), ...rest]);
const plan = (...rest: TraceEvent[]) => timed([ev('PLAN_PROPOSED', 'PENDING_APPROVAL', 'p'), ...rest]);

describe('temporal trace verification', () => {
  it('accepts a complete single-approval run with execution and rollback', () => {
    const trace = decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('EXECUTION_INTENT', 'op', 'a', { operationId: 'o1' }), ev('EXECUTION_RESULT', 'EXECUTED', 'a'), ev('ROLLBACK_INTENT', 'rollback intent', 'a'), ev('ROLLBACK_RESULT', 'ROLLED_BACK', 'a'));
    expect(verifyTrace(trace, { requiredApprovals: 1 })).toMatchObject({ violation: null, finalStatus: 'ROLLED_BACK', family: 'decision' });
  });
  it('accepts a dual-approval plan', () => {
    const trace = plan(ev('PLAN_APPROVAL_RECORDED', 'PENDING_APPROVAL', 'a'), ev('PLAN_APPROVAL_RECORDED', 'APPROVED', 'b'));
    expect(verifyTrace(trace, { requiredApprovals: 2 }).finalStatus).toBe('APPROVED');
  });

  const cases: Array<[string, string, () => TraceEvent[], object?]> = [
    ['T1', 'ILLEGAL_TRANSITION', () => decision(ev('EXECUTION_RESULT', 'EXECUTED', 'a'))],
    ['T1', 'ILLEGAL_TRANSITION', () => [ev('APPROVAL_RECORDED', 'APPROVED', 'a')]],
    ['T1', 'ILLEGAL_TRANSITION', () => decision(ev('APPROVAL_RECORDED', 'REJECTED', 'a'))],
    ['T1', 'ILLEGAL_TRANSITION', () => decision(ev('REJECTED', 'rejected', 'a'), ev('REJECTED', 'rejected', 'a'))],
    ['T2', 'APPROVAL_BYPASS', () => decision(ev('EXECUTION_INTENT', 'op', 'a'))],
    ['T2', 'APPROVAL_BYPASS', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a')), { requiredApprovals: 2 }],
    ['T3', 'DUPLICATE_REVIEWER', () => decision(ev('APPROVAL_RECORDED', 'PENDING_APPROVAL', 'a'), ev('APPROVAL_RECORDED', 'APPROVED', 'a')), { requiredApprovals: 2 }],
    ['T4', 'SELF_APPROVAL', () => plan(ev('PLAN_APPROVAL_RECORDED', 'APPROVED', 'p'))],
    ['T4', 'SELF_APPROVAL', () => decision(ev('APPROVAL_RECORDED', 'PENDING_APPROVAL', 'p')), { independentApproval: true }],
    ['T5', 'EXPIRED_AUTHORIZATION', () => decision(ev('EXPIRED', 'approval expired', 'a'), ev('APPROVAL_RECORDED', 'APPROVED', 'b'))],
    ['T5', 'EXPIRED_AUTHORIZATION', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a')), { expiresAt: '2030-01-01T00:00:00Z' }],
    ['T5', 'EXPIRED_AUTHORIZATION', () => { const t = decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('EXECUTION_INTENT', 'op', 'a')); return t; }, { expiresAt: '2030-01-01T00:00:03Z' }],
    ['T6', 'STALE_EVIDENCE', () => plan(ev('PLAN_STALE', 'STALE', 'a'), ev('PLAN_APPROVAL_RECORDED', 'APPROVED', 'b'))],
    ['T6', 'STALE_EVIDENCE', () => plan(ev('PLAN_APPROVAL_RECORDED', 'APPROVED', 'a', { inputHash: 'b'.repeat(64) }))],
    ['T7', 'REPLAY', () => decision(ev('PROPOSED', 'pending approval', 'p'))],
    ['T8', 'INVALID_ROLLBACK', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('ROLLBACK_INTENT', 'rollback intent', 'a'))],
    ['T8', 'INVALID_ROLLBACK', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('EXECUTION_INTENT', 'op', 'a'), ev('EXECUTION_RESULT', 'EXECUTED', 'a'), ev('ROLLBACK_RESULT', 'ROLLED_BACK', 'a'))],
    ['T8', 'INVALID_ROLLBACK', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('EXECUTION_INTENT', 'op', 'a'), ev('EXECUTION_RESULT', 'EXECUTED', 'a'), ev('ROLLBACK_INTENT', 'i', 'a'), ev('ROLLBACK_RESULT', 'ROLLED_BACK', 'a'), ev('ROLLBACK_INTENT', 'i', 'a'))],
    ['T8', 'INVALID_ROLLBACK', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('EXECUTION_INTENT', 'op', 'a'), ev('EXECUTION_RESULT', 'CONFLICT', 'a'), ev('ROLLBACK_INTENT', 'i', 'a'))],
    ['T9', 'TIME_REGRESSION', () => decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a', { occurredAt: '2001-01-01T00:00:00Z' }))],
    ['T10', 'EVIDENCE_REBOUND', () => decision(ev('REJECTED', 'rejected', 'a', { planHash: 'c'.repeat(64) }))],
  ];
  it.each(cases)('%s: reports %s with a trace and a plain explanation', (id, expected, build, context = {}) => {
    const result = verifyTrace(build(), context).violation;
    expect(result?.property).toMatchObject({ id, code: expected });
    expect(result?.schemaVersion).toBe('king-temporal-counterexample-1');
    expect(result?.trace.length).toBe(result!.atIndex + 1);
    expect(result?.explanation.length).toBeGreaterThan(20);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it('lists every property once with the implementation it guards', () => {
    expect(TEMPORAL_PROPERTIES.map((p) => p.code)).toEqual(['ILLEGAL_TRANSITION', 'APPROVAL_BYPASS', 'DUPLICATE_REVIEWER', 'SELF_APPROVAL', 'EXPIRED_AUTHORIZATION', 'STALE_EVIDENCE', 'REPLAY', 'INVALID_ROLLBACK', 'TIME_REGRESSION', 'EVIDENCE_REBOUND']);
    for (const property of TEMPORAL_PROPERTIES) expect(property.guards.length).toBeGreaterThan(0);
    for (const row of LIFECYCLE) expect(row.emittedBy).toMatch(/Service\./);
  });

  it('finds replays across a whole ledger', () => {
    const one = { ...ev('PROPOSED', 'pending approval', 'p', { sequence: 1, eventHash: 'x'.repeat(64) }), occurredAt: new Date(T0).toISOString() };
    const twoSameHash = { ...ev('APPROVAL_RECORDED', 'APPROVED', 'a', { sequence: 2, eventHash: 'x'.repeat(64) }), occurredAt: new Date(T0 + 1000).toISOString() };
    expect(verifyAuditTraces([one, twoSameHash]).violations.map((v) => v.property.code)).toContain('REPLAY');
    const run = (id: string, operation: string, base: number) => timed([
      ev('PROPOSED', 'pending approval', 'p', { decisionId: id, sequence: base }), ev('APPROVAL_RECORDED', 'APPROVED', 'a', { decisionId: id, sequence: base + 1 }),
      ev('EXECUTION_INTENT', 'op', 'a', { decisionId: id, sequence: base + 2, operationId: operation })]);
    const report = verifyAuditTraces([...run('d1', 'same-op', 1), ...run('d2', 'same-op', 4)]);
    expect(report.valid).toBe(false);
    expect(report.decisions.find((d) => d.decisionId === 'd2')?.valid).toBe(false);
    const known = () => ({ requiredApprovals: 1 as const, expiresAt: new Date(T0 + 3_600_000).toISOString() });
    expect(verifyAuditTraces([...run('d1', 'op-1', 1), ...run('d2', 'op-2', 4)], known).valid).toBe(true);
  });

  it('keeps decisions independent and orders by sequence', () => {
    const a = timed([ev('PROPOSED', 'pending approval', 'p', { decisionId: 'x', sequence: 1 }), ev('REJECTED', 'rejected', 'r', { decisionId: 'x', sequence: 3 })]);
    const b = timed([ev('PLAN_PROPOSED', 'PENDING_APPROVAL', 'p', { decisionId: 'y', sequence: 2 }), ev('PLAN_REJECTED', 'REJECTED', 'r', { decisionId: 'y', sequence: 4 })]);
    const report = verifyAuditTraces([b[1], a[1], b[0], a[0]]);
    expect(report).toMatchObject({ verdict: 'PASS', valid: true, eventsChecked: 4 });
    expect(report.decisions.map((d) => d.family).sort()).toEqual(['decision', 'plan']);
  });

  // An independent description of the same workflow: legal runs are the words of a regular expression.
  describe('differential check against a regular-expression reference', () => {
    const token: Record<string, [string, string, string]> = {
      P: ['PROPOSED', 'pending approval', 'p'], a: ['APPROVAL_RECORDED', 'PENDING_APPROVAL', ''], A: ['APPROVAL_RECORDED', 'APPROVED', ''], R: ['REJECTED', 'rejected', 'r'], X: ['EXPIRED', 'approval expired', 'x'],
      I: ['EXECUTION_INTENT', 'intent', 'x'], C: ['EXECUTION_RECONCILIATION_REQUIRED', 'unresolved', 'x'], E: ['EXECUTION_RESULT', 'EXECUTED', 'x'], K: ['EXECUTION_RESULT', 'CONFLICT', 'x'], Q: ['EXECUTION_RESULT', 'PARTIAL', 'x'],
      e: ['EXECUTION_RECONCILED', 'EXECUTED', 'x'], f: ['EXECUTION_RECONCILED', 'FAILED', 'x'], q: ['EXECUTION_RECONCILED', 'PARTIAL', 'x'], V: ['ROLLBACK_CONFLICT', 'differs', 'x'], S: ['ROLLBACK_INTENT', 'rollback intent', 'x'], W: ['ROLLBACK_RESULT', 'ROLLED_BACK', 'x'], w: ['ROLLBACK_RESULT', 'PARTIAL', 'x'],
    };
    // A trace may stop at any point, so the legal words are the prefixes of complete runs.
    const legal = /^Pa*(?:R|X|A(?:X|IC*(?:[EQeq](?:V|S[Ww]?)?|[Kf])?)?)?$/;
    const build = (word: string) => { let approver = 0; return timed(word.split('').map((t) => { const [type, outcome, actor] = token[t]; return ev(type, outcome, t === 'a' || t === 'A' ? `r${approver++}` : actor); })); };
    const alphabet = Object.keys(token);
    it('agrees on every word that starts with a proposal, up to length 5', () => {
      let count = 0;
      const walk = (word: string) => { count++; expect(verifyTrace(build(word)).violation === null, word).toBe(legal.test(word)); if (word.length < 5) for (const t of alphabet) walk(word + t); };
      walk('P');
      expect(count).toBeGreaterThan(80000);
    });
    it('agrees on words that do not start with a proposal', () => {
      for (const t of alphabet.filter((x) => x !== 'P')) for (const u of alphabet) expect(verifyTrace(build(t + u)).violation === null, t + u).toBe(false);
    });
    it('agrees on 30,000 random longer words, half of them one edit from a legal word', () => {
      let seed = 7; const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
      const legalWords = ['PaaA', 'PAIEV', 'PAICCE', 'PAIQSw', 'PAIES', 'PAICCq', 'PAIKS', 'PAIfS', 'PAIESW'];
      for (let i = 0; i < 30000; i++) {
        let word = legalWords[Math.floor(rand() * legalWords.length)];
        if (rand() < 0.5) word = 'P' + Array.from({ length: 1 + Math.floor(rand() * 9) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
        else { const at = 1 + Math.floor(rand() * (word.length - 1)); word = word.slice(0, at) + alphabet[Math.floor(rand() * alphabet.length)] + word.slice(at + (rand() < 0.5 ? 1 : 0)); }
        expect(verifyTrace(build(word)).violation === null, word).toBe(legal.test(word));
      }
    });
  });
});

describe('Büchi model checking', () => {
  const ring = { init: [0], succ: (s: number) => [(s + 1) % 3], key: String, label: (s: number) => new Set(s === 2 ? ['goal'] : ['idle']) };
  it('finds a lasso when a response never comes and none when it recurs', () => {
    const starve = violatesResponse('goal after idle', (l) => l.has('idle'), (l) => l.has('goal'));
    expect(checkProperty(ring, starve).holds).toBe(true);
    const stuck = { ...ring, succ: (s: number) => (s === 1 ? [1] : [(s + 1) % 3]) };
    const result = checkProperty(stuck, starve);
    expect(result.holds).toBe(false);
    expect(result.lasso?.cycle).toEqual([1]);
    expect(validateLasso(stuck, starve, [], result.lasso!)).toBeNull();
  });
  it('uses fairness to rule out runs that ignore an action', () => {
    const system = { init: [0], succ: (s: number) => (s === 0 ? [0, 1] : [1]), key: String, label: (s: number) => new Set(s === 0 ? ['waiting'] : ['done']) };
    const starve = violatesResponse('waiting forever', (l) => l.has('waiting'), (l) => l.has('done'));
    expect(checkProperty(system, starve).holds).toBe(false);
    const fair = { name: 'leaves', assumption: 'the exit is eventually taken', holds: (s: number) => s === 1 };
    expect(checkProperty(system, starve, [fair]).holds).toBe(true);
  });
  it('rejects a lasso that is not a run', () => {
    const starve = violatesResponse('x', (l) => l.has('idle'), (l) => l.has('goal'));
    expect(validateLasso(ring, starve, [], { prefix: [], cycle: [0, 2] })).toMatch(/not a transition|cannot read|No accepting/);
  });
  it('agrees with the transitive-closure reference on 3,000 random systems and automata', () => {
    const result = runRandomReference(3000);
    expect(result.agree).toBe(result.cases);
    expect(result.nonEmpty).toBeGreaterThan(300);
  });
  it('reports a safety violation by closure as well', () => {
    expect(emptinessByClosure(ring, violatesAlwaysNot('x', (l) => l.has('goal')))).toBe(false);
  });
});

describe('governance properties', () => {
  const outcomes = runAllProperties();
  it('holds every safety property and every liveness property under its fairness assumptions', () => {
    for (const o of outcomes.filter((x) => x.kind === 'safety' || x.withFairness)) expect(o.holds, `${o.family}/${o.required} ${o.id}`).toBe(true);
  });
  it('fails each liveness property without fairness, with a valid lasso', () => {
    const unfair = outcomes.filter((x) => x.kind === 'liveness' && !x.withFairness);
    expect(unfair.length).toBe(PROPERTIES.filter((p) => p.kind === 'liveness').reduce((n, p) => n + p.families.length * 2, 0));
    for (const o of unfair) { expect(o.holds).toBe(false); expect(o.lassoValid).toBe(true); expect(o.counterexample?.explanation).toMatch(/no fairness assumed/); }
  });
  it('agrees with the independent reference on every property', () => { for (const o of outcomes) expect(o.referenceAgrees).toBe(true); });
  it('notices every deliberately broken transition table', () => {
    for (const m of runTableMutants()) expect(m.killed, m.id).toBe(true);
  });
});

describe('bounded exploration of the real services', () => {
  it('finds no counterexample, matches the abstraction and kills every non-equivalent mutation', () => {
    const run = spawnSync(process.execPath, ['--experimental-transform-types', '--import', '../../formal-assurance/temporal/loader.mjs', '../../formal-assurance/temporal/run.ts', '--depth', '4', '--mutation-depth', '5'], { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, maxBuffer: 64 * 1024 * 1024, cwd: process.cwd() });
    expect(run.status, run.stderr).toBe(0);
    const report = JSON.parse(run.stdout);
    for (const e of report.explorations) expect(e.counterexample, e.id).toBeNull();
    expect(report.simulation.unmatched).toEqual([]);
    expect(report.mutations.filter((m: any) => !m.killed && !m.equivalent)).toEqual([]);
    expect(report.mutations.length).toBeGreaterThanOrEqual(13);
  }, 240_000);
});

describe('fairness assumptions and looping counterexamples', () => {
  const liveness = PROPERTIES.filter((spec) => spec.kind === 'liveness');
  const cases = liveness.flatMap((spec) => spec.families.flatMap((family) => ([1, 2] as const).map((required) => ({ spec, options: { family, required } as SystemOptions }))));
  it('each liveness property fails without fairness, with a lasso that really is a run of the system', () => {
    for (const { spec, options } of cases) {
      const system = buildSystem(options); const negation = spec.negation(options);
      const found = checkProperty(system, negation, []);
      expect(found.holds, `${spec.id} ${options.family}/${options.required}`).toBe(false);
      expect(validateLasso(system, negation, [], found.lasso!)).toBeNull();
    }
  });
  it('each such lasso breaks a stated fairness assumption, so fairness is what excludes it', () => {
    for (const { spec, options } of cases) {
      const system = buildSystem(options); const negation = spec.negation(options); const fairness = spec.fairness!(options);
      const unfair = checkProperty(system, negation, []).lasso!;
      expect(validateLasso(system, negation, fairness, unfair), `${spec.id} ${options.family}/${options.required}`).not.toBeNull();
      // Weak fairness fails when an action stays enabled around the cycle and is never taken.
      expect(fairness.some((f) => unfair.cycle.every((state) => !f.holds(state))), `${spec.id} ${options.family}/${options.required}`).toBe(true);
    }
  });
  it('the property holds under fairness, and fairness is not vacuous: each action is enabled somewhere reachable', () => {
    for (const { spec, options } of cases) {
      const system = buildSystem(options); const negation = spec.negation(options); const fairness = spec.fairness!(options);
      expect(checkProperty(system, negation, fairness).holds).toBe(true);
      expect(emptinessByClosure(system, negation, fairness)).toBe(true);
      expect(fairness.length).toBeGreaterThan(0);
    }
    // time-passes is enabled in a fresh window, expiry in a closed one.
    const o: SystemOptions = { family: 'decision', required: 1 };
    const s = buildSystem(o);
    const reached = new Map<string, Abs>(); const queue = [...s.init];
    while (queue.length) { const x = queue.pop()!; const k = absKey(x); if (reached.has(k)) continue; reached.set(k, x); queue.push(...s.succ(x)); }
    for (const name of ['TICK', 'EXPIRED', 'EXECUTION_RESULT', 'EXECUTION_RECONCILED', 'ROLLBACK_RESULT']) {
      expect([...reached.values()].some((x) => s.succ(x).some((t) => t.last === name)), name).toBe(true);
    }
  });
});

describe('missing ledger evidence is NOT VERIFIED, never PASS', () => {
  const lifecycle = decision(ev('APPROVAL_RECORDED', 'APPROVED', 'a'), ev('EXECUTION_INTENT', 'op', 'a', { operationId: 'op-1' }));
  const known = { requiredApprovals: 1 as const, expiresAt: new Date(T0 + 3_600_000).toISOString() };
  it('an approval and execution history with no saved count or expiry is NOT_VERIFIED for both', () => {
    const report = verifyAuditTraces(lifecycle);
    expect(report.verdict).toBe('NOT_VERIFIED');
    expect(report.valid).toBe(false);
    expect(report.violations).toEqual([]);
    expect(report.notVerified.map((item) => item.check).sort()).toEqual(['APPROVAL_COUNT', 'EXPIRY']);
  });
  it('supplying only one of them still leaves the other NOT_VERIFIED', () => {
    expect(verifyAuditTraces(lifecycle, () => ({ requiredApprovals: 1 })).notVerified.map((item) => item.check)).toEqual(['EXPIRY']);
    expect(verifyAuditTraces(lifecycle, () => ({ expiresAt: known.expiresAt })).notVerified.map((item) => item.check)).toEqual(['APPROVAL_COUNT']);
    expect(verifyAuditTraces(lifecycle, () => ({ requiredApprovals: 1, expiresAt: 'not a date' })).verdict).toBe('NOT_VERIFIED');
  });
  it('supplying both gives PASS, and a violation still wins over missing evidence', () => {
    expect(verifyAuditTraces(lifecycle, () => known)).toMatchObject({ verdict: 'PASS', valid: true, notVerified: [] });
    const bypass = decision(ev('EXECUTION_INTENT', 'op', 'a', { operationId: 'op-1' }));
    expect(verifyAuditTraces(bypass).verdict).toBe('VIOLATION');
  });
  it('a history with no approval or execution needs neither, and an empty ledger proves nothing', () => {
    expect(verifyAuditTraces(decision(ev('REJECTED', 'rejected', 'r'))).verdict).toBe('PASS');
    expect(verifyAuditTraces([]).verdict).toBe('NOT_VERIFIED');
  });
  it('the saved expiry is decided when supplied: an approval after it is a violation, not a pass', () => {
    const late = verifyAuditTraces(lifecycle, () => ({ requiredApprovals: 1, expiresAt: new Date(T0 + 1500).toISOString() }));
    expect(late.verdict).toBe('VIOLATION');
    expect(late.violations[0].property.code).toBe('EXPIRED_AUTHORIZATION');
  });
});

describe('administrative events share the ledger but are not lifecycle events', () => {
  const consumed = (extra: Partial<TraceEvent> = {}) => ({ ...ev('SANDBOX_STORAGE_DIAGNOSTIC_CONSUMED', 'authorized', 'admin', { decisionId: 'sandbox-authorization', operationId: 'diag-1', sequence: 1 }), occurredAt: new Date(T0).toISOString(), ...extra });
  const known = () => ({ requiredApprovals: 1 as const, expiresAt: new Date(T0 + 3_600_000).toISOString() });
  it('sets aside the exact sandbox-authorization shape and still checks the real decisions', () => {
    const history = decision(ev('REJECTED', 'rejected', 'r')).map((e, i) => ({ ...e, sequence: i + 2 }));
    const report = verifyAuditTraces([consumed(), ...history], known);
    expect(report).toMatchObject({ verdict: 'PASS', administrativeEvents: 1, violations: [] });
    expect(report.decisions).toHaveLength(1);
  });
  it('does not let the exemption hide a real violation', () => {
    const bypass = decision(ev('EXECUTION_INTENT', 'op', 'a', { operationId: 'op-1' })).map((e, i) => ({ ...e, sequence: i + 2 }));
    expect(verifyAuditTraces([consumed(), ...bypass], known).verdict).toBe('VIOLATION');
  });
  it('exempts only the writers\' exact shape: another decision id, or an unknown type, is still a violation', () => {
    expect(verifyAuditTraces([consumed({ decisionId: 'decision-1' })], known).violations[0]?.property.code).toBe('ILLEGAL_TRANSITION');
    expect(verifyAuditTraces([{ ...consumed(), eventType: 'SANDBOX_SOMETHING_ELSE' }], known).violations[0]?.property.code).toBe('ILLEGAL_TRANSITION');
  });
  it('still detects a replayed administrative event, and a ledger of only administrative events is NOT_VERIFIED', () => {
    const one = consumed({ eventHash: 'f'.repeat(64) }); const two = consumed({ sequence: 2, eventHash: 'f'.repeat(64) });
    expect(verifyAuditTraces([one, two], known).violations.map((v) => v.property.code)).toContain('REPLAY');
    expect(verifyAuditTraces([consumed()], known).verdict).toBe('NOT_VERIFIED');
  });
});

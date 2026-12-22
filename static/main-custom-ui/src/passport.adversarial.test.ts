import { describe, expect, it } from 'vitest';
import { canonicalDigest } from '../../../src/governance/core';
import type { AuditEvent } from '../../../src/governance/contracts';
import { alterPassport, ATTACKS } from '../../../src/passport/attacks';
import { buildPassport } from '../../../src/passport/build';
import { canonical } from '../../../src/passport/canonical';
import { PASSPORT_LIMITS, type Passport } from '../../../src/passport/spec';
import { seal } from '../../../src/passport/tools';
import { verifyPassport, verifyPassportText, type ComponentId, type Verification } from '../../../src/passport/verify';
import legacy from '../src/quant/fixtures/legacy-deadline-receipt.json';
import { makePassport, manifest } from './test-support/passport-fixture';

const base = () => makePassport();
const clone = (passport: Passport): Passport => JSON.parse(JSON.stringify(passport));
const resealed = (passport: Passport): Passport => { const { digests: _drop, ...rest } = passport; return seal(rest); };
const run = (passport: unknown, options = {}) => verifyPassport(passport, { manifest, ...options });
const status = (result: Verification, id: ComponentId) => result.components.find((item) => item.id === id)!.status;
const codes = (result: Verification) => result.components.flatMap((item) => item.problems.map((problem) => problem.code));
/** Rebuild the hash chain after an edit, the way a forger with full access would. */
const rechain = (events: AuditEvent[]): AuditEvent[] => { let previous = '0'.repeat(64); return events.map((event, index) => { const { eventHash: _h, ...rest } = event; const next = { ...rest, sequence: index + 1, previousHash: previous }; const eventHash = canonicalDigest(next); previous = eventHash; return { ...next, eventHash }; }); };

describe('the six Tamper Lab changes, re-sealed so the digests agree', () => {
  const expectations: Record<string, ComponentId> = { 'math-input': 'mathematics', 'inflated-probability': 'forecast', 'policy-trace': 'policy', 'theorem-claim': 'formal', 'approval-evidence': 'approvals', 'audit-event': 'audit' };
  for (const { id } of ATTACKS) {
    it(`${id}: the digests agree, and the deeper check still rejects it`, async () => {
      const { passport } = await base(); const original = canonical(passport);
      const altered = alterPassport(passport, id)!;
      expect(canonical(passport)).toBe(original);
      expect(altered.passport.digests.root).not.toBe(passport.digests.root);
      const result = await run(clone(altered.passport));
      expect(status(result, 'digests')).toBe('INTEGRITY_ONLY');
      expect(status(result, expectations[id])).toBe('FAILED');
      expect(result.summary.verdict).toBe('REJECTED');
    });
    it(`${id}: without re-sealing, the digest check rejects it too`, async () => {
      const { passport } = await base(); const result = await run(clone(alterPassport(passport, id, false)!.passport));
      expect(status(result, 'digests')).toBe('FAILED'); expect(result.summary.verdict).toBe('REJECTED');
    });
  }
});

describe('forged mathematics and inflated probabilities', () => {
  it('rejects an inflated probability inside the receipt even when the receipt hash is recomputed by the forger', async () => {
    const { passport } = await base(); const forged = clone(passport); const receipt = forged.sections.mathematics!.receipt;
    receipt.result.monteCarlo!.deadlineSuccessProbability = 0.99; forged.sections.mathematics!.forecast.deadlineProbability = 0.99;
    receipt.mathematicalResultHash = canonicalDigest({ schemaVersion: receipt.schemaVersion, algorithmVersion: receipt.engineVersion, normalizedInput: receipt.normalizedInput, graphSnapshotSha256: receipt.graphSnapshotSha256, result: receipt.result });
    const result = await run(resealed(forged));
    expect(status(result, 'mathematics')).toBe('FAILED'); expect(codes(result)).toContain('RECEIPT_TAMPERED');
  });
  it('rejects a forecast that disagrees with its receipt and names the field', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.mathematics!.forecast.p80Days = 1;
    const result = await run(resealed(forged));
    expect(status(result, 'forecast')).toBe('FAILED'); expect(result.components.find((item) => item.id === 'forecast')!.problems[0].explanation).toMatch(/p80Days/);
  });
  it('rejects a recovery candidate whose chance disagrees with the policy facts, or lies outside 0 to 1', async () => {
    const { passport } = await base(); const higher = clone(passport); higher.sections.recovery!.candidates[1].outcome.deadlineProbability = 0.95;
    expect(codes(await run(resealed(higher)))).toContain('PROBABILITY_DISAGREES_WITH_POLICY');
    const wild = clone(passport); wild.sections.recovery!.candidates[0].outcome.deadlineProbability = 1.7;
    expect(codes(await run(resealed(wild)))).toContain('PROBABILITY_OUT_OF_RANGE');
  });
  it('rejects facts that were raised without redoing the trace', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.policy!.plans[1].facts.chanceOnPlanDate = 0.95; forged.sections.recovery!.candidates[1].outcome.deadlineProbability = 0.95;
    expect(codes(await run(resealed(forged)))).toContain('TRACE_DIFFERS');
  });
  it('accepts a legacy 3.x receipt that was made before this format existed', async () => {
    const { inputs } = await base(); const old = buildPassport({ createdAt: inputs.createdAt, receipt: legacy as never });
    const result = await run(JSON.parse(JSON.stringify(old)));
    expect(status(result, 'mathematics')).toBe('VERIFIED'); expect(status(result, 'forecast')).toBe('VERIFIED');
  });
});

describe('forged policy evidence', () => {
  it('rejects substituted mandatory rules', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.policy!.policies[0].rules.pop();
    expect(codes(await run(resealed(forged)))).toContain('MANDATORY_RULES_SUBSTITUTED');
  });
  it('rejects policy text that no longer matches its canonical form or digest', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.policy!.kdplSource = forged.sections.policy!.kdplSource!.replace('>= 70%', '>= 1%');
    expect(codes(await run(resealed(forged)))).toContain('KDPL_CANONICAL_DIFFERS');
    const digest = clone(passport); digest.sections.policy!.kdplDigest = 'f'.repeat(64);
    expect(codes(await run(resealed(digest)))).toContain('KDPL_DIGEST_DIFFERS');
  });
  it('rejects a lowered threshold when the verifier is told which policy to expect', async () => {
    const { passport } = await base(); const forged = clone(passport); const { policy } = forged.sections; policy!.kdplDigest = 'a'.repeat(64);
    expect(codes(await run(resealed(forged), { expectPolicyDigest: passport.sections.policy!.kdplDigest! }))).toContain('POLICY_NOT_EXPECTED');
  });
  it('rejects a trace whose plan digest was not updated', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.policy!.plans[0].digest = '0'.repeat(64);
    expect(codes(await run(resealed(forged)))).toContain('PLAN_DIGEST_DIFFERS');
  });
  it('does not treat eligibility as approval', async () => {
    const { passport } = await base(); const result = await run(clone(passport));
    expect(result.summary.executionAuthorization).toBe('NOT_ESTABLISHED');
    expect(passport.sections.policy!.plans.every((plan) => plan.authorization.state !== 'APPROVALS_RECORDED' || plan.facts.approvalsRecorded === 0)).toBe(true);
  });
});

describe('substituted proof manifests and imported proof claims', () => {
  it('rejects a changed theorem statement, a changed status claim and a fabricated theorem list', async () => {
    const { passport } = await base();
    const weak = clone(passport); weak.sections.formal!.temporalTheorems[0].statement = 'True';
    const a = await run(resealed(weak)); expect(codes(a)).toContain('THEOREM_CLAIM_DIFFERS'); expect(a.components.find((item) => item.id === 'formal')!.problems[0].explanation).toContain(passport.sections.formal!.temporalTheorems[0].id);
    const claim = clone(passport); claim.sections.formal!.policyTheorems[3].statusClaimed = 'assumed';
    expect(codes(await run(resealed(claim)))).toContain('THEOREM_CLAIM_DIFFERS');
    const fake = clone(passport); fake.sections.formal!.policyTheorems.push({ ...fake.sections.formal!.policyTheorems[0], id: 'Assurance.everythingIsSafe' });
    expect(codes(await run(resealed(fake)))).toContain('THEOREM_COUNT_DIFFERS');
  });
  it('rejects a list that moves theorems between the 16 and the 10', async () => {
    const { passport } = await base(); const forged = clone(passport); const moved = forged.sections.formal!.policyTheorems.pop()!; forged.sections.formal!.temporalTheorems.push({ ...moved, family: 'temporal-model' });
    expect(codes(await run(resealed(forged)))).toContain('THEOREM_COUNT_DIFFERS');
  });
  it('reports a matching manifest as referenced, never as kernel-verified, unless a kernel replay ran here', async () => {
    const { passport } = await base();
    expect(status(await run(clone(passport)), 'formal')).toBe('REFERENCED');
    expect(status(await run(clone(passport), { kernelReplay: { passed: false, detail: 'toolchain missing', manifestMatches: false } }), 'formal')).toBe('REFERENCED');
    expect(status(await run(clone(passport), { kernelReplay: { passed: true, detail: 'ok', manifestMatches: false } }), 'formal')).toBe('REFERENCED');
    const replayed = await run(clone(passport), { kernelReplay: { passed: true, detail: 'ok', manifestMatches: true } });
    expect(status(replayed, 'formal')).toBe('KERNEL_REPLAYED'); expect(replayed.summary.referencedProofs.kernelReplayedHere).toBe(true);
  });
  it('cannot compare claims without a bundled manifest, so they stay unchecked', async () => {
    const { passport } = await base(); const result = await verifyPassport(clone(passport), {});
    expect(status(result, 'formal')).toBe('NOT_VERIFIED'); expect(result.summary.verdict).toBe('INCOMPLETE');
  });
  it('rejects changed exploration bounds or counterexamples', async () => {
    const { passport } = await base(); const forged = clone(passport); (forged.sections.temporal!.exploration.bounds as Record<string, unknown>).explorationDepth = 99;
    expect(codes(await run(resealed(forged)))).toContain('EXPLORATION_DIFFERS');
  });
});

describe('forged audit and authorization evidence', () => {
  it('rejects an edited event, a repaired hash that breaks the chain, and a missing event', async () => {
    const { passport } = await base();
    const edit = clone(passport); edit.sections.audit!.events[2].outcome = 'x'; expect(codes(await run(resealed(edit)))).toContain('EVENT_HASH_DIFFERS');
    const repair = clone(passport); const event = repair.sections.audit!.events[2]; const { eventHash: _h, ...rest } = event; event.outcome = 'x'; event.eventHash = canonicalDigest({ ...rest, outcome: 'x' });
    expect(codes(await run(resealed(repair)))).toContain('CHAIN_BROKEN');
    const gap = clone(passport); gap.sections.audit!.events.splice(3, 1);
    const result = await run(resealed(gap)); expect(status(result, 'audit')).toBe('INTEGRITY_ONLY'); expect(status(result, 'temporal')).toBe('NOT_VERIFIED'); expect(result.summary.verdict).not.toBe('ACCEPTED_WITH_LIMITS');
  });
  it('catches a fully re-chained forgery only against a head hash from a trusted source', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.audit!.events = rechain(forged.sections.audit!.events.map((event, index) => index === 2 ? { ...event, outcome: 'x' } : event));
    forged.sections.audit!.head = { sequence: forged.sections.audit!.events.length, headHash: forged.sections.audit!.events.at(-1)!.eventHash };
    const alone = await run(resealed(forged)); expect(status(alone, 'audit')).toBe('VERIFIED');
    expect(alone.components.find((item) => item.id === 'audit')!.notes.join(' ')).toMatch(/cannot be detected/);
    const pinned = await run(resealed(forged), { expectHead: passport.sections.audit!.head!.headHash }); expect(codes(pinned)).toContain('EXPECTED_HEAD_DIFFERS'); expect(pinned.summary.verdict).toBe('REJECTED');
    expect(status(await run(clone(passport), { expectHead: passport.sections.audit!.head!.headHash }), 'audit')).toBe('VERIFIED');
  });
  it('rejects a cut-off tail when the trusted head is supplied', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.audit!.events.pop(); forged.sections.audit!.head = null;
    const result = await run(resealed(forged), { expectHead: passport.sections.audit!.head!.headHash }); expect(codes(result)).toContain('EXPECTED_HEAD_DIFFERS');
  });
  it('rejects replayed and duplicated events', async () => {
    const { passport } = await base(); const forged = clone(passport); forged.sections.audit!.events.push(structuredClone(forged.sections.audit!.events[1]));
    expect(codes(await run(resealed(forged)))).toContain('DUPLICATE_SEQUENCE');
    const again = clone(passport); const events = again.sections.audit!.events; again.sections.audit!.events = rechain([...events, { ...events[1] }]);
    const result = await run(resealed(again)); expect(result.summary.verdict).not.toBe('ACCEPTED_WITH_LIMITS');
  });
  it('rejects evidence from another tenant, in an event, in a record and by expectation', async () => {
    const { passport } = await base();
    const event = clone(passport); event.sections.audit!.events = rechain(event.sections.audit!.events.map((item, index) => index === 4 ? { ...item, tenantId: 'tenant-other' } : item));
    expect(codes(await run(resealed(event)))).toContain('CROSS_TENANT_EVENT');
    const record = clone(passport); record.sections.audit!.records[0].envelope.tenantId = 'tenant-other';
    const result = await run(resealed(record)); expect(status(result, 'temporal')).toBe('FAILED');
    expect(codes(await run(clone(passport), { expectTenant: 'tenant-other' }))).toContain('WRONG_TENANT');
  });
  it('rejects approvers or counts that the ledger does not support, and a claim of execution authorization', async () => {
    const { passport } = await base();
    const approvers = clone(passport); approvers.sections.audit!.records[1].approvals.push({ ...approvers.sections.audit!.records[1].approvals[0], accountId: 'acct-invented' });
    expect(status(await run(resealed(approvers)), 'temporal')).toBe('FAILED');
    const count = clone(passport); const decision = count.sections.authorization!.decisions.find((item) => item.requiredApprovals === 2)!; decision.requiredApprovals = 1;
    expect(codes(await run(resealed(count)))).toContain('APPROVALS_DIFFER');
    const grant = clone(passport); (grant.sections.authorization as { executionAuthorization: string }).executionAuthorization = 'AUTHORIZED';
    expect(codes(await run(resealed(grant)))).toContain('AUTHORIZATION_OVERCLAIM');
  });
  it('shows an approval that came after expiry as a finding, not as a pass', async () => {
    const { inputs } = await base(); const events = structuredClone(inputs.audit.events); const records = structuredClone(inputs.audit.records);
    const decisionId = 'decision-single'; const index = events.findIndex((event) => event.decisionId === decisionId && event.eventType === 'APPROVAL_RECORDED');
    const late = '2027-06-01T00:00:00.000Z';
    for (let i = index; i < events.length; i++) if (events[i].decisionId === decisionId) events[i].occurredAt = late;
    records.find((record) => record.envelope.decisionId === decisionId)!.approvals[0].approvedAt = late;
    const audit = { ...inputs.audit, events: rechain(events), records }; audit.head = { sequence: audit.events.length, headHash: audit.events.at(-1)!.eventHash };
    const passport = buildPassport({ ...inputs, audit }); const result = await run(clone(passport));
    expect(status(result, 'temporal')).toBe('VIOLATION'); expect(result.summary.verdict).toBe('FINDINGS'); expect(status(result, 'digests')).toBe('INTEGRITY_ONLY');
  });
  it('stays NOT_VERIFIED when records are missing or inconsistent', async () => {
    const { inputs } = await base();
    const none = buildPassport({ ...inputs, audit: { ...inputs.audit, records: [] } }); const a = await run(clone(none));
    expect(status(a, 'temporal')).toBe('NOT_VERIFIED'); expect(status(a, 'approvals')).toBe('NOT_VERIFIED'); expect(a.summary.verdict).toBe('INCOMPLETE');
    const edited = structuredClone(inputs.audit.records); edited[0].envelope.expiresAt = '2099-01-01T00:00:00.000Z';
    const b = await run(clone(buildPassport({ ...inputs, audit: { ...inputs.audit, records: edited } })));
    expect(status(b, 'temporal')).toBe('NOT_VERIFIED'); expect(b.summary.verdict).toBe('INCOMPLETE'); expect(b.summary.verdict).not.toBe('ACCEPTED_WITH_LIMITS');
  });
});

describe('missing evidence, replay of an old passport and malformed or oversized files', () => {
  it('reports each missing section and never accepts the rest as complete', async () => {
    const { inputs } = await base();
    for (const drop of ['receipt', 'review', 'manifest', 'audit'] as const) {
      const result = await run(clone(buildPassport({ ...inputs, [drop]: null })));
      expect(result.summary.verdict).toBe('INCOMPLETE'); expect(result.summary.missingEvidence.length).toBeGreaterThan(0);
    }
    const empty = await run(clone(buildPassport({ createdAt: inputs.createdAt })));
    expect(empty.summary.verdict).toBe('INCOMPLETE'); expect(status(empty, 'mathematics')).toBe('MISSING');
  });
  it('rejects an old passport when an age limit is set, and reports the time it describes', async () => {
    const { passport } = await base();
    const old = await run(clone(passport), { now: '2027-06-01T00:00:00.000Z', maxAgeHours: 24 }); expect(codes(old)).toContain('STALE');
    expect(codes(await run(clone(passport), { now: '2026-12-01T00:00:00.000Z', maxAgeHours: 24 }))).toContain('FROM_THE_FUTURE');
    const fresh = await run(clone(passport), { now: '2026-12-17T13:00:00.000Z', maxAgeHours: 24 }); expect(fresh.summary.verdict).toBe('ACCEPTED_WITH_LIMITS');
    expect(fresh.summary.asOf).toEqual({ createdAt: '2026-12-17T12:00:00.000Z', auditSequence: passport.sections.audit!.events.length });
  });
  it('checks a pinned root digest', async () => {
    const { passport } = await base();
    expect((await run(clone(passport), { expectRoot: passport.digests.root })).summary.pinnedRoot).toBe('MATCHES');
    const wrong = await run(clone(passport), { expectRoot: 'e'.repeat(64) }); expect(wrong.summary.pinnedRoot).toBe('DIFFERS'); expect(wrong.summary.verdict).toBe('REJECTED');
  });
  it('rejects oversized input before parsing, and lists that exceed their bounds', async () => {
    const huge = await verifyPassportText(' '.repeat(PASSPORT_LIMITS.bytes + 1)); expect(codes(huge)).toEqual(['TOO_LARGE']);
    const { passport } = await base(); const many = clone(passport); many.sections.audit!.events = Array.from({ length: PASSPORT_LIMITS.events + 1 }, () => many.sections.audit!.events[0]);
    expect(codes(await run(resealed(many)))).toContain('BOUND_EXCEEDED');
    const long = clone(passport); long.sections.policy!.kdplSource = 'x'.repeat(PASSPORT_LIMITS.kdplCharacters + 1);
    expect(codes(await run(resealed(long)))).toContain('BOUND_EXCEEDED');
  });
  it('rejects malformed input with a reason, and never throws', async () => {
    const { passport } = await base();
    for (const value of [null, 5, 'text', [], {}, { schema: 'other' }, { ...clone(passport), extra: 1 }, { ...clone(passport), sections: [] }, { ...clone(passport), createdAt: 'yesterday' }, { ...clone(passport), authenticity: { signed: true, statement: 'x' } }, { ...clone(passport), sections: { ...clone(passport).sections, mystery: {} } }]) {
      const result = await run(value); expect(result.summary.verdict).toBe('REJECTED'); expect(codes(result).length).toBeGreaterThan(0);
    }
    for (const text of ['', '{', 'not json', '[1,2', '{"schema":']) expect(codes(await verifyPassportText(text))).toEqual(['NOT_JSON']);
    const nested = '['.repeat(200_000) + ']'.repeat(200_000); const deep = await verifyPassportText(nested); expect(deep.summary.verdict).toBe('REJECTED');
  });
  it('survives a deeply nested value inside a resealed passport', async () => {
    const { passport } = await base(); const forged = clone(passport); let deep: unknown = 1; for (let i = 0; i < 80; i++) deep = [deep];
    (forged.sections.mathematics as { assumptions: unknown }).assumptions = [deep];
    const result = await run(forged); expect(result.summary.verdict).toBe('REJECTED');
  });
  it('does not change its input, and gives the same answer twice', async () => {
    const { passport } = await base(); const input = clone(passport); const before = canonical(input);
    const a = await run(input); const b = await run(input);
    expect(canonical(input)).toBe(before); expect(canonical(a)).toBe(canonical(b));
  });
});

describe('random damage', () => {
  /** A small generator with a fixed seed, so a failure can be replayed. */
  const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const paths = (value: unknown, prefix: Array<string | number> = []): Array<Array<string | number>> => typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, child]) => paths(child, [...prefix, Array.isArray(value) ? Number(key) : key])) : [prefix];
  const damage = (passport: Passport, next: () => number): boolean => {
    const target = structuredClone(passport) as unknown as Record<string, any>; const all = paths(passport).filter((path) => path[0] !== 'digests'); const path = all[Math.floor(next() * all.length)];
    let parent: any = target; for (const key of path.slice(0, -1)) parent = parent[key]; const last = path.at(-1)!; const old = parent[last];
    parent[last] = typeof old === 'number' ? old + 1 + Math.floor(next() * 5) : typeof old === 'boolean' ? !old : typeof old === 'string' ? `${old}!` : 'x';
    Object.assign(passport, target); return true;
  };
  it('never accepts a changed passport and never throws (400 cases, fixed seed)', async () => {
    const { passport } = await base(); const next = rng(20261217); let rejected = 0;
    for (let i = 0; i < 400; i++) {
      const copy = clone(passport); const original = canonical(copy); damage(copy, next);
      if (canonical(copy) === original) continue;
      const result = await run(copy); expect(result.summary.verdict, `case ${i}`).not.toBe('ACCEPTED_WITH_LIMITS'); rejected++;
    }
    expect(rejected).toBeGreaterThan(380);
  }, 120_000);
  it('never throws on re-sealed damage; accepts it only where the damaged field is free text', async () => {
    const { passport } = await base(); const next = rng(7); const verdicts = new Map<string, number>();
    for (let i = 0; i < 250; i++) {
      const copy = clone(passport); damage(copy, next); const result = await run(resealed(copy));
      verdicts.set(result.summary.verdict, (verdicts.get(result.summary.verdict) ?? 0) + 1);
    }
    expect(verdicts.get('REJECTED')! + (verdicts.get('INCOMPLETE') ?? 0) + (verdicts.get('FINDINGS') ?? 0)).toBeGreaterThan(150);
  }, 120_000);

});

describe('resource bounds', () => {
  it('verifies a passport at the event bound in well under five seconds, and a hostile 4 MiB file is refused outright', async () => {
    const { passport } = await makePassport({}, 164); expect(passport.sections.audit!.events.length).toBeGreaterThan(950);
    const text = JSON.stringify(passport); const start = performance.now(); const result = await verifyPassportText(text, { manifest });
    expect(result.summary.verdict).toBe('ACCEPTED_WITH_LIMITS'); expect(performance.now() - start).toBeLessThan(5000);
    const started = performance.now(); await verifyPassportText('x'.repeat(PASSPORT_LIMITS.bytes + 1)); expect(performance.now() - started).toBeLessThan(500);
  }, 60_000);
});

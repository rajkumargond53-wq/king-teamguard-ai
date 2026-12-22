import { describe, expect, it } from 'vitest';
import { compileKdpl } from '../../../../src/quant/kdpl';
import { enforceRules, evaluateFacts, type Facts } from '../../../../src/quant/symbolic';
import { evaluateDraft, highlight, readPolicyFile, TEMPLATES } from './playground';
import { checkPlans, type PolicyView } from './policyView';

const facts: Facts = { chanceOnPlanDate: 0.9, chanceOnOriginalDate: 0.9, deadlineMoveDays: 0, unconfirmedOverlaps: 0, changeCount: 1, overtimeDays: 0, cost: null, scopeAuthorized: true, mandatoryScopeKept: true, withinEngineLimits: true, evidenceComplete: true, evidenceIsLive: true, evidenceAgeHours: 0, receiptVerified: null, approvalsRecorded: 0, proposerApproved: false };
function search(change: Partial<Facts> = {}, problems: PolicyView['review']['problems'] = []): PolicyView {
  const rules = enforceRules(null, []); const all = { ...facts, ...change } as Facts;
  const review = { algorithmVersion: 'x', ...rules, problems, digest: 'd', plans: [{ id: 'a', facts: all, ...evaluateFacts({ ...rules, problems }, all), digest: 'p' }] };
  const plans = checkPlans(review, [{ id: 'a', label: 'Plan A', measure: 'a chance of 90.0%' }]); return { review, plans, chosen: plans[0], heldBack: null, sentences: [], summary: {} as any };
}
const text = (id: string) => TEMPLATES.find((item) => item.id === id)!.source;
const compiled = (id: string) => { const result = compileKdpl(text(id)); if (!result.ok) throw new Error(id); return result; };
const read = Date.parse('2026-12-17T08:00:00Z'); const hours = (n: number) => read + n * 3_600_000; const at = new Date(read).toISOString();

describe('policy playground', () => {
  it('ages live evidence up to the moment of the evaluation', async () => {
    expect((await evaluateDraft(compiled('fresh'), search(), at, hours(3))).plans[0].eligible).toBe(true);
    const old = await evaluateDraft(compiled('fresh'), search(), at, hours(5)); expect(old.plans[0]).toMatchObject({ eligible: false, reasons: ['The evidence is older than four hours.'] }); expect(old.outcomes.VIOLATED).toBe(1);
    // After a day the built-in rule withholds it too, whatever the draft says.
    expect((await evaluateDraft(compiled('date'), search(), at, hours(25))).plans[0].eligible).toBe(false);
    expect((await evaluateDraft(compiled('fresh'), search({ evidenceIsLive: false, evidenceAgeHours: null }), at, hours(99))).plans[0].eligible).toBe(true);
  });
  it('leaves the search as it was, and repeats its digest', async () => {
    const active = search(); const before = JSON.stringify(active); const first = await evaluateDraft(compiled('cost'), active, at, hours(1)); expect(JSON.stringify(active)).toBe(before);
    expect((await evaluateDraft(compiled('cost'), active, at, hours(1))).review.digest).toBe(first.review.digest); expect((await evaluateDraft(compiled('date'), active, at, hours(1))).review.digest).not.toBe(first.review.digest); expect(first.outcomes).toEqual({ SATISFIED: 0, VIOLATED: 0, UNKNOWN: 1, CONFLICT: 0 });
  });
  it('lets no plan pass when the search itself could not be read', async () => {
    const result = await evaluateDraft(compiled('guardrails'), search({}, [{ code: 'malformed', at: 'review', message: 'Unreadable.' }]), at, hours(0)); expect(result.passed).toBe(0); expect(result.plans[0].eligible).toBe(false); expect(result.plans[0].reasons.length).toBeGreaterThan(0);
  });
  it('has templates that do what their names say, and shows each text unchanged', () => {
    expect(TEMPLATES.filter((item) => !compileKdpl(item.source).ok).map((item) => item.id)).toEqual(['bypass', 'syntax']);
    for (const source of [...TEMPLATES.map((item) => item.source), '', '"open', '‮@ é 😀', 'x'.repeat(20_000)]) expect(highlight(source, compileKdpl(source).diagnostics).map((piece) => piece.text).join('')).toBe(source);
  });
  it('imports only a small UTF-8 file with a valid policy', async () => {
    const file = (body: Uint8Array<ArrayBuffer>, name = 'a.kdpl') => ({ name, size: body.length, arrayBuffer: async () => body.buffer }); const bytes = (value: string) => new TextEncoder().encode(value);
    expect(await readPolicyFile(file(bytes(text('cost').replaceAll('\n', '\r\n'))))).toEqual({ ok: true, source: text('cost') });
    for (const bad of [file(bytes(text('cost')), 'a.json'), file(bytes('x'.repeat(50_000))), file(new Uint8Array([0xff, 0xfe])), file(bytes(text('bypass'))), file(bytes(''))]) expect((await readPolicyFile(bad)).ok).toBe(false);
  });
});

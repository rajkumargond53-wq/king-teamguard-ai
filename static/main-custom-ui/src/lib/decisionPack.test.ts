import { describe, expect, it } from 'vitest';
import { buildDecisionPack, packToHtml, packToMarkdown, packToText, type PackInput } from './decisionPack';

const evil = 'See <img src=x onerror=alert(1)> [click](javascript:alert(1)) [~admin] @all https://bad.example\u202e **x**\nnew line';
const build = (change: any = {}, options: Partial<PackInput> = {}) => buildDecisionPack({ scope: 'PAY', hideNames: false, receipt: null, now: Date.parse('2026-03-03T02:00:00Z'),
  analysis: { capturedAt: '2026-03-02T00:00:00.000Z', algorithmVersion: 'engine', inputHash: 'a'.repeat(64), monteCarlo: { runCount: 1000, seed: 7, completionDays: { p50Days: 1, p80Days: 2, p95Days: 3 } }, recovery: { options: { confirmedOverlaps: [{ predecessor: 'PAY-1', successor: 'PAY-2', evidence: evil }] } },
    phase3b: { mode: 'receipt', result: { mathematicalResultHash: 'b'.repeat(64) } }, evidence: { calendar: 'UTC', issues: [{ key: 'PAY-1' }, { key: 'PAY-2' }, { key: 'PAY-12' }] }, ...change } as any,
  decision: { verdict: 'AT RISK', reasons: ['PAY-12 waits for PAY-1 and XX-9.'], cautions: [], algorithmVersion: 'rules', probability: 0.4, target: 0.8, deadline: '2026-04-10', view: null, plan: null, rejected: [], rejectedCount: 0, limitations: ['None known.'], improve: [], approval: 'Nothing.', indicators: [] } as any, ...options });

describe('decision pack', () => {
  it('keeps text from people inert in every format', () => {
    const html = packToHtml(build(), 'confluence'); const page = document.createElement('div'); page.innerHTML = html;
    expect(page.querySelector('img, a, script')).toBeNull(); expect(page.textContent).toContain('<img src=x onerror=alert(1)>');
    const markdown = packToMarkdown(build());
    expect(markdown).not.toMatch(/(^|[^\\])<img/); expect(markdown).not.toContain('[click]('); expect(markdown).not.toContain('https://'); expect(markdown).not.toContain('@all'); expect(markdown).not.toContain('\u202e');
    expect(markdown).toContain('\\*\\*x\\*\\* new line'); expect(packToText(build(), 'confluence')).not.toContain('[~admin]');
  });
  it('states the receipt status it was given and never upgrades it', () => {
    const line = (receipt: any) => packToText(build({}, { receipt }), 'jira');
    expect(line(null)).toContain('Receipt status: not checked in this session.'); expect(line({ status: 'tampered' })).toContain('FAILED the integrity check'); expect(line({ status: 'verified', checkedAt: 'T' })).toContain('verified by recalculation at T');
    expect(packToText(build({ phase3b: undefined }, { receipt: { status: 'verified' } as any }), 'jira')).toContain('Receipt status: not available.');
  });
  it('includes provenance, digest, freshness and the synthetic label', () => {
    const text = packToText(build(), 'confluence');
    for (const part of ['Jira, read with the author', '26 hours', 'b'.repeat(64), 'a'.repeat(64), 'Required chance for GO: 80.0%', 'Recorded reason']) expect(text).toContain(part);
    const synthetic = build({ evidenceSource: 'synthetic-scenario' }); for (const output of [packToHtml(synthetic, 'jira'), packToText(synthetic, 'jira'), packToMarkdown(synthetic)]) expect(output).toContain('SYNTHETIC DATA, NOT FROM JIRA');
  });
  it('leaves out every key when asked, without mixing PAY-1 and PAY-12', () => {
    const hidden = build({}, { hideNames: true }); const all = packToHtml(hidden, 'confluence') + packToText(hidden, 'jira') + packToMarkdown(hidden);
    expect(all).not.toMatch(/PAY|XX-9/); expect(all).toContain('Issue 3 waits for Issue 1 and another issue.'); expect(all).toContain('Recorded reason: withheld');
  });

  it('includes bounded intelligence evidence and only a Passport tied to this receipt', () => {
    const change = { intelligence: {
      counterfactual: { state: 'computed', items: [{ changes: ['Shorten PAY-1'], chanceBefore: 0.4, chanceAfter: 0.6 }], limitations: ['Bounded search.'], requiresConfirmation: [] },
      robustness: { state: 'computed', subject: { label: 'Shorten PAY-1' }, summary: { holds: 3, scenarios: 4, worstChance: 0.4 }, algorithmVersion: 'robust.1' },
    } };
    const passport = { schema: 'passport', sections: { mathematics: { receipt: { mathematicalResultHash: 'b'.repeat(64) } } }, digests: { root: 'c'.repeat(64) }, createdAt: '2026-03-02T00:00:00.000Z' } as unknown as PackInput['passport'];
    const pack = packToText(build(change, { passport, hideNames: true }), 'confluence');
    for (const text of ['Shorten Issue 1', 'requires human review', '3 of 4 applicable stress scenarios', 'c'.repeat(64), 'No candidate policy evaluation']) expect(pack.toLowerCase()).toContain(text.toLowerCase());
    expect(pack).not.toContain('PAY-1');
    expect(packToText(build({ ...change, phase3b: undefined }, { passport }), 'confluence')).not.toContain('c'.repeat(64));
  });

  it.each(['ELIGIBLE', 'WITHHELD'])('uses the actual ADI policy review before sharing a recommendation (%s)', (eligibility) => {
    const intelligence = {
      state: 'complete', headline: 'Try shortening PAY-1', decision: { kind: 'RECOMMEND', planId: 'p1' },
      recommended: { id: 'p1', label: 'Shorten PAY-1', p80Days: 4, chanceOriginal: 0.6, chancePlan: 0.7 },
      baseline: { p80Days: 5 }, certificate: { plansEvaluated: 2, plansEligible: eligibility === 'ELIGIBLE' ? 1 : 0 },
      review: { digest: 'd'.repeat(64), plans: [{ id: 'p1', eligibility }] },
    };
    const text = packToText(build({ intelligence }, { hideNames: true }), 'confluence');
    expect(text).toContain('Advanced Decision Intelligence policy check');
    expect(text).toContain('d'.repeat(64));
    if (eligibility === 'ELIGIBLE') {
      expect(text).toContain('recommends Shorten Issue 1 for human review');
      expect(text).toContain('Separate human approval is required');
      expect(text).toContain('60.0%');
      expect(text).toContain('70.0%');
    } else {
      expect(text).not.toContain('recommends Shorten');
      expect(text).toContain('has no eligible policy result');
    }
  });
});

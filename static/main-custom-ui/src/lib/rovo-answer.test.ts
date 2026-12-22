import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { explainDecision, verifyDecisionReceipt } from '../../../../src/rovo-answer';
import { explainDecision as readDecision } from '../../../../src/rovo-read';

const trusted = { principal: { accountId: 'u' }, installation: { contexts: [{ cloudId: 't' }] } };
const issue = (n: number, blocks: number[], days: number | null = 3 + n) => ({ id: String(n), key: `LIVE-${n}`, fields: { summary: `Issue ${n}`, status: { name: 'Open', statusCategory: { key: 'new' } }, timeoriginalestimate: days === null ? null : days * 28_800, issuelinks: blocks.map((target) => ({ type: { name: 'Blocks' }, outwardIssue: { key: `LIVE-${target}`, fields: {} } })) } });
let issues: unknown[]; let last = true;
const deadline = '2030-01-01T00:00:00.000Z'; const base = { projectKey: 'LIVE', seed: 7, mode: 'recovery' };
const both = async (extra: object = {}) => ({ data: await readDecision({ ...base, ...extra }, trusted) as any, answer: await explainDecision({ ...base, ...extra }, trusted) as any });

/** Every label and every text in an answer. */
function strings(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') found.push(value); else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { if (!Array.isArray(value)) found.push(key); strings(item, found); }
  return found;
}
// camelCase, snake_case, dotted names, kebab-case codes and "name=value".
const CODE = /\b[a-z]+[A-Z]\w*|\w_\w|\b[a-z]{2,}\.[a-z]{2,}|\b(?:proposal|combo|king|limits|jira-original|human)-\w+|insufficient-evidence|not-requested|\w=\S|\b(?:SATISFIED|VIOLATED|UNKNOWN|CONFLICT|WITHHELD|DENY)\b/;
const leaks = (answer: unknown) => strings(answer).filter((text) => CODE.test(text.replace(/\b[0-9a-f]{64}\b/g, '')));

beforeEach(() => {
  issues = [1, 2, 3, 4, 5, 6].map((n) => issue(n, n < 6 ? [n + 1] : [])); last = true; requestJira.mockReset();
  requestJira.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => url.includes('/search/jql') ? { issues, isLast: last } : { key: 'LIVE' } }));
});

describe('what the Rovo agent receives', () => {
  it('holds no code-like name, in any label or text, in any mode', async () => {
    // The scan itself must see the names that leaked on 3.23.0.
    for (const name of ['remainingForecast', 'policyCheck.meaning', 'unconfirmedOverlaps.statement', 'searchMeaning', 'heldBack', 'recovery.decision', 'coverage=3 of 13']) expect(CODE.test(name), name).toBe(true);
    expect(leaks((await both({ deadline })).data).length).toBeGreaterThan(20);
    for (const extra of [{}, { deadline }, { deadline, requiredChancePercent: 80 }, { deadline: '2020-01-01T00:00:00.000Z', requiredChancePercent: 95 }, { mode: 'baseline' }, { mode: 'sensitivity', deadline }, { mode: 'receipt' }]) expect(leaks((await both(extra)).answer), JSON.stringify(extra)).toEqual([]);
  });

  it('keeps every fact of the structured result', async () => {
    for (const extra of [{}, { deadline }, { deadline, requiredChancePercent: 80 }]) {
      const { data, answer } = await both(extra); const { recovery } = data; const text = strings(answer);
      const entries = [...recovery.testedChanges, ...recovery.testedCombinations]; const shown = [...answer.Recovery['Single changes'], ...answer.Recovery.Combinations];
      expect(shown).toHaveLength(entries.length); expect(entries.length).toBeGreaterThan(5);
      entries.forEach((entry, index) => {
        expect(shown[index]).toMatchObject({ Plan: entry.summary, 'Policy result': entry.policyCheck, Recommendation: entry.recommendation, Warning: entry.warning ?? 'None' });
        expect(shown[index]['Chances of meeting the deadline']).toEqual(entry.chancesOfMeetingDeadline.filter((item: any) => item.chance !== null).map((item: any) => `${item.label}: ${item.chance}`));
      });
      for (const fact of [recovery.coverage.statement, recovery.unconfirmedOverlaps.statement, recovery.searchMeaning, recovery.policyCheck.coverage, recovery.policyCheck.meaning, recovery.policyCheck.chosen, recovery.policyCheck.heldBack, recovery.decision.recommendedPlan, recovery.limits, data.nextStep, data.receipt?.digest]) if (fact) expect(text).toContain(fact);
      expect(answer['Total schedule']['Chance of meeting the deadline']).toBe(data.monteCarlo.deadlineSuccessProbability ?? 'No deadline was given');
      if (data.policyVerdict.verdict) expect(answer['Forecast verdict']).toMatchObject({ Result: data.policyVerdict.verdict, 'Required chance': '80.0%' }); else expect(answer['Forecast verdict']).toMatch(/^Not given/);
    }
  });

  it('abstains without estimates and gives no chance', async () => {
    issues = [issue(1, [2], null), issue(2, [], null)]; const { answer } = await both({ deadline, requiredChancePercent: 80 });
    expect(answer).toMatchObject({ Result: 'Not enough evidence', 'Issues without an estimate': ['LIVE-1', 'LIVE-2'], 'Number of issues without an estimate': 2, 'Total schedule': 'No forecast, because the evidence is not complete.', Recovery: { Result: 'No change was tested', 'Policy result': 'The policy was not evaluated because no candidate was evaluated.' }, 'Forecast verdict': { Result: 'INSUFFICIENT EVIDENCE' } });
    expect(leaks(answer)).toEqual([]); expect(JSON.stringify({ ...answer, 'Forecast verdict': null })).not.toMatch(/\d%/);
  });

  it('does not reuse a forecast verdict as a policy result outside recovery mode', async () => {
    const { answer } = await both({ mode: 'baseline', deadline, requiredChancePercent: 80 });
    expect(answer['Forecast verdict']).toHaveProperty('Result');
    expect(answer['Policy result']).toBe('The policy was not evaluated because no candidate was evaluated.');
    expect(answer).not.toHaveProperty('Recovery');
  });

  it('describes a partial read and every refusal without a code', async () => {
    last = false; expect(leaks((await both({ deadline })).answer)).toEqual([]); last = true;
    for (const input of [{ projectKey: 'no' }, 'LIVE', { ...base, requiredChancePercent: 400 }, { inputs: {} }, { ...base, durationAssumptionsJson: '{' }]) { const answer = await explainDecision(input as any, trusted) as any; expect(Object.keys(answer)).toEqual(['Result', 'Reason', 'Jira was read', 'Forecast verdict', 'Policy result']); expect(leaks(answer)).toEqual([]); }
    const receipt = await verifyDecisionReceipt({ projectKey: 'LIVE', seed: 7, receiptJson: '{}' }, trusted) as any; expect(receipt['Receipt check']).toMatch(/^(?:Not a valid receipt|This receipt version is not supported)$/); expect(leaks(receipt)).toEqual([]);
  });

  it('is what the manifest calls, and the prompt names no field', () => {
    const manifest = readFileSync('../../manifest.yml', 'utf8'); expect(manifest).toContain('handler: rovo-answer.explainDecision'); expect(manifest).toContain('handler: rovo-answer.verifyDecisionReceipt');
    const prompt = manifest.slice(manifest.indexOf('prompt:'), manifest.indexOf('actions:')); expect(prompt.match(/\b[a-z]+[A-Z]\w*|\b[a-z]+\.[a-z]+\b/g)).toEqual(['durationAssumptionsJson']);
    expect(prompt).toContain('Never change, waive or guess a policy result');
  });
});

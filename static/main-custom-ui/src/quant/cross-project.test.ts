import { beforeEach, describe, expect, it, vi } from 'vitest';
const { requestJira } = vi.hoisted(() => ({ requestJira: vi.fn() }));
vi.mock('@forge/api', () => ({ default: { asUser: () => ({ requestJira }) }, route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((text, part, index) => text + part + String(values[index] ?? ''), '') }));
vi.mock('@forge/kvs', () => { class Filter { and() { return this; } } return { default: { entity: () => ({ get: async () => null }) }, Filter, FilterConditions: { notExists: () => ({}), equalTo: () => ({}) }, Sort: {}, WhereConditions: { greaterThan: () => ({}) } }; });
import { handler } from '../../../../src/jira-admin-page';
import { analyzeCrossProject, findCycles, type CrossIssue } from '../../../../src/quant/cross-project';
import { scenarioCrossProject } from '../../../../src/scenario/cross-project.js';

const node = (key: string, estimateDays: number | null = 1, category: CrossIssue['category'] = 'new'): CrossIssue => ({ key, summary: key, category, estimateDays, dueDate: null });
const run = (issues: CrossIssue[], edges: Array<[string, string]>, extra = {}) => analyzeCrossProject({ projectKeys: ['A'], issues, edges, complete: true, unread: [], ...extra });

describe('cross-project analysis', () => {
  it('finds cycles exactly where brute-force reachability does', () => {
    let state = 11; const next = () => { state = (state * 48271) % 2147483647; return state / 2147483647; };
    for (let trial = 0; trial < 150; trial += 1) {
      const keys = Array.from({ length: 7 }, (_, index) => `K-${index + 1}`); const links = new Map(keys.map((key) => [key, keys.filter(() => next() < 0.2)]));
      const reach = (from: string) => { const seen = new Set<string>(); const queue = [...links.get(from)!]; while (queue.length) { const key = queue.pop()!; if (!seen.has(key)) { seen.add(key); queue.push(...links.get(key)!); } } return seen; };
      const all = new Map(keys.map((key) => [key, reach(key)])); const expected = [...new Set(keys.filter((key) => all.get(key)!.has(key)).map((key) => keys.filter((other) => other === key || (all.get(key)!.has(other) && all.get(other)!.has(key))).join()))].sort();
      expect(findCycles(keys, links).map((group) => group.join()).sort()).toEqual(expected);
    }
  });
  it('adds the longest open chain and skips finished work', () => {
    const { blockers } = run([node('A-1'), node('A-2'), node('B-1', 3), node('B-2', 2), node('C-1', 5), node('C-2', 9, 'done')], [['B-1', 'A-1'], ['A-1', 'A-2'], ['B-2', 'B-1'], ['C-1', 'B-1'], ['C-2', 'B-1']]);
    expect(blockers).toMatchObject([{ key: 'B-1', state: 'open', waitDays: 8, downstream: 2, blocks: ['A-1'] }]);
  });
  it('never treats an issue it cannot see as finished', () => {
    const direct = run([node('A-1')], [['X-1', 'A-1']]); expect(direct).toMatchObject({ finishedBlockers: 0, counts: { notVisible: 1 }, blockers: [{ key: 'X-1', state: 'not-visible', summary: null, waitDays: null, waitReason: 'X-1 is not visible to your account.' }] });
    const behind = run([node('A-1'), node('B-1', 3)], [['B-1', 'A-1'], ['X-1', 'B-1']]); expect(behind.blockers[0]).toMatchObject({ waitDays: null, waitReason: 'X-1 is not visible to your account.' });
  });
  it('gives no wait for missing estimates, circles or unread blockers', () => {
    expect(run([node('A-1'), node('B-1', null)], [['B-1', 'A-1']]).blockers[0].waitReason).toContain('no estimate');
    const circle = run([node('A-1'), node('B-1')], [['B-1', 'A-1'], ['A-1', 'B-1']]); expect(circle.cycles).toEqual([{ keys: ['A-1', 'B-1'], projects: ['A', 'B'] }]); expect(circle.blockers[0].waitReason).toContain('circular');
    expect(run([node('A-1'), node('B-1')], [['B-1', 'A-1'], ['C-1', 'B-1']], { unread: ['C-1'], complete: false })).toMatchObject({ counts: { notVisible: 0 }, blockers: [{ waitDays: null, waitReason: 'C-1 was not read.' }] });
  });
  it('covers every case in the synthetic example', () => {
    const result = analyzeCrossProject(scenarioCrossProject as any); expect(result.blockers.map((item) => [item.key, item.waitDays])).toEqual(expect.arrayContaining([['SYNTH_NET-4', 5], ['SYNTH_VENDOR-31', null], ['SYNTH_LEGAL-9', null], ['SYNTH_OPS-5', null]]));
    expect(result.finishedBlockers).toBe(1); expect(result.cycles).toHaveLength(1);
  });
});

describe('cross-project resolver', () => {
  beforeEach(() => { requestJira.mockReset(); });
  const call = (payload: unknown) => (handler as any)({ call: { functionKey: 'analyzeCrossProject', payload }, context: { cloudId: 't', accountId: 'u' } }, { principal: { accountId: 'u' } });
  const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
  const raw = (id: number, key: string, blockedBy: string[] = [], category = 'new') => ({ id: String(id), key, fields: { summary: `Summary ${key}`, status: { statusCategory: { key: category } }, timeoriginalestimate: 28_800, issuelinks: blockedBy.map((other) => ({ type: { name: 'Blocks' }, inwardIssue: { key: other } })) } });
  const jira = (visible: Record<string, any>, refuse = false) => requestJira.mockImplementation(async (url: string) => {
    if (url.includes('/project/')) return reply({ id: '1' });
    const jql = new URLSearchParams(url.split('?')[1]).get('jql')!;
    if (jql.startsWith('project in')) return reply({ issues: Object.values(visible).filter((item) => item.key.startsWith('LIVE-')), isLast: true });
    if (refuse) return reply({}, 400);
    return reply({ issues: [...jql.matchAll(/"([^"]+)"/g)].flatMap(([, key]) => visible[key] ? [visible[key]] : []), isLast: true });
  });
  const list = (...items: any[]) => Object.fromEntries(items.map((item) => [item.key, item]));

  it('follows blockers as the user and reads only', async () => {
    jira(list(raw(1, 'LIVE-1', ['B-1', 'H-1']), raw(2, 'B-1', ['C-1']), raw(3, 'C-1', [], 'done')));
    const { data } = await call({ projectKeys: ['LIVE'] });
    expect(data.result).toMatchObject({ state: 'complete', counts: { notVisible: 1 } }); expect(data.result.blockers.map((item: any) => [item.key, item.state, item.waitDays])).toEqual([['B-1', 'open', 1], ['H-1', 'not-visible', null]]);
    expect(requestJira.mock.calls.every(([, request]) => request === undefined)).toBe(true);
  });
  it('reports unknown state when Jira refuses the lookup or the chain is too long', async () => {
    jira(list(raw(1, 'LIVE-1', ['B-1'])), true); const refused = (await call({ projectKeys: ['LIVE'] })).data; expect(refused.result.state).toBe('partial'); expect(refused.result.blockers[0].state).toBe('unknown');
    jira(list(raw(1, 'LIVE-1', ['B-1']), raw(2, 'B-1', ['B-2']), raw(3, 'B-2', ['B-3']), raw(4, 'B-3', ['B-4']), raw(5, 'B-4')));
    const long = (await call({ projectKeys: ['LIVE'] })).data; expect(long.result.state).toBe('partial'); expect(long.result.blockers[0]).toMatchObject({ key: 'B-1', waitDays: null }); expect(long.warnings.join()).toContain('beyond that');
  });
  it('stops before reading issues when a project is not available', async () => {
    requestJira.mockImplementation(async () => reply({}, 404)); expect(await call({ projectKeys: ['LIVE'] })).toMatchObject({ ok: false, error: { code: 'PROJECT_ACCESS_DENIED' } }); expect(requestJira).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it } from 'vitest';
import { checkSetup } from './setupCheck';
const base = { synthetic: false, state: 'ready', failure: null, projects: 2, selected: ['A'], issuePage: { issues: [{}], hasMore: false }, analysis: null, history: null } as any;
const item = (input: any, id: string) => checkSetup({ ...base, ...input }).find((entry) => entry.id === id)!;
describe('setup check', () => {
  it('does not report anything it cannot see as working', () => { expect(item({}, 'rovo').state).toBe('unknown'); expect(item({}, 'history').state).toBe('unknown'); expect(item({}, 'estimates').state).toBe('unknown'); });
  it('tells a Jira failure apart from no access', () => {
    expect(item({ failure: { code: 'X', message: 'Jira is down.', retryable: true } }, 'jira')).toMatchObject({ state: 'action', detail: 'Jira is down.' });
    expect(item({ projects: 0 }, 'jira').detail).toContain('no project'); expect(item({ projects: 0, state: 'loading' }, 'jira').state).toBe('unknown');
  });
  it('names missing estimates and links', () => {
    const analysis = { evidence: { issues: [{ durationSource: 'missing' }, { durationSource: 'human-estimate' }] }, graph: { edgeCount: 0 } };
    expect(item({ analysis }, 'estimates').detail).toContain('1 of 2'); expect(item({ analysis }, 'links').state).toBe('action');
  });
});

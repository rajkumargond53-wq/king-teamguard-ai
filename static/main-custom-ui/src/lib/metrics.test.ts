import { describe, expect, it } from 'vitest';
import { summarizeIssues } from './metrics';
import { scoreIssue } from './risk';
import type { JiraIssue } from '../types';

const issue = (overrides: Partial<JiraIssue> = {}): JiraIssue => ({
  id: '1', key: 'NOVA-1', summary: 'Sample', projectKey: 'NOVA', status: 'To Do', statusCategory: 'new', priority: 'High', issueType: 'Task', assignee: null, dueDate: null, created: null, resolved: null, links: [], ...overrides,
});

describe('deterministic risk scoring', () => {
  it('explains every signal and caps the score at 100', () => {
    const result = scoreIssue(issue({ priority: 'Highest', dueDate: '2020-01-01' }), new Date('2025-01-01T00:00:00Z'));
    expect(result.score).toBe(100);
    expect(result.band).toBe('Critical');
    expect(result.reasons).toEqual(expect.arrayContaining(['Highest priority (+45)', 'Past due date (+35)', 'Unassigned work (+12)', 'No linked issue context (+8)']));
  });

  it('handles malformed optional fields without throwing', () => {
    const malformed = { ...issue(), priority: undefined, issueType: undefined, links: undefined } as unknown as JiraIssue;
    expect(() => scoreIssue(malformed)).not.toThrow();
  });

  it('does not score closed work as overdue', () => {
    expect(scoreIssue(issue({ statusCategory: 'done', resolved: '2024-01-01', dueDate: '2020-01-01' }), new Date('2025-01-01')).reasons).not.toContain('Past due date (+35)');
  });
});

describe('page metrics', () => {
  it('clearly aggregates only the provided issue page', () => {
    const data = summarizeIssues([issue(), issue({ id: '2', key: 'NOVA-2', status: 'Done', statusCategory: 'done', resolved: '2025-01-01', assignee: 'Rae' })]);
    expect(data.open).toBe(1);
    expect(data.done).toBe(1);
    expect(data.byPerson).toEqual({ Unassigned: 1, Rae: 1 });
    expect(data.byStatus).toEqual({ 'To Do': 1, Done: 1 });
  });
});

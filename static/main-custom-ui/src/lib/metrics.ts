import type { JiraIssue } from '../types';
import { scoreIssue } from './risk';

export function summarizeIssues(issues: JiraIssue[]) {
  const open = issues.filter((issue) => issue.statusCategory !== 'done' && issue.resolved === null).length;
  const done = issues.length - open;
  const highRisk = issues.filter((issue) => ['Critical', 'High'].includes(scoreIssue(issue).band)).length;
  const overdue = issues.filter((issue) => {
    if (!issue.dueDate || issue.statusCategory === 'done' || issue.resolved) return false;
    const due = new Date(`${issue.dueDate}T23:59:59Z`);
    return !Number.isNaN(due.getTime()) && due < new Date();
  }).length;
  const byStatus = issues.reduce<Record<string, number>>((result, issue) => {
    result[issue.status] = (result[issue.status] || 0) + 1;
    return result;
  }, {});
  const byPerson = issues.reduce<Record<string, number>>((result, issue) => {
    const person = issue.assignee || 'Unassigned';
    result[person] = (result[person] || 0) + 1;
    return result;
  }, {});
  return { open, done, highRisk, overdue, byStatus, byPerson };
}

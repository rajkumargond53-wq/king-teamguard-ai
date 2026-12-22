import type { JiraIssue } from '../types';

export type RiskAssessment = { score: number; band: 'Critical' | 'High' | 'Watch' | 'Low'; reasons: string[] };

const PRIORITY_POINTS: Record<string, number> = {
  highest: 45, blocker: 45, critical: 40, high: 32, major: 28, medium: 18, normal: 12, low: 8, minor: 6,
};

/** Deterministic, explainable scoring from fields returned by Jira. */
export function scoreIssue(issue: JiraIssue, today = new Date()): RiskAssessment {
  const reasons: string[] = [];
  let score = 0;
  const priority = typeof issue.priority === 'string' ? issue.priority.toLowerCase() : '';
  const priorityPoints = PRIORITY_POINTS[priority];
  if (priorityPoints) {
    score += priorityPoints;
    reasons.push(`${issue.priority} priority (+${priorityPoints})`);
  }

  if (issue.dueDate && issue.statusCategory !== 'done' && issue.resolved === null) {
    const due = new Date(`${issue.dueDate}T23:59:59Z`);
    if (!Number.isNaN(due.getTime()) && due < today) {
      score += 35;
      reasons.push('Past due date (+35)');
    }
  }

  if (!issue.assignee && issue.statusCategory !== 'done' && !issue.resolved) {
    score += 12;
    reasons.push('Unassigned work (+12)');
  }

  const links = Array.isArray(issue.links) ? issue.links : [];
  if (links.length === 0 && issue.statusCategory !== 'done' && (issue.issueType || '').toLowerCase() !== 'epic') {
    score += 8;
    reasons.push('No linked issue context (+8)');
  }

  const bounded = Math.min(score, 100);
  const band = bounded >= 70 ? 'Critical' : bounded >= 50 ? 'High' : bounded >= 25 ? 'Watch' : 'Low';
  if (reasons.length === 0) reasons.push('No configured risk signals found');
  return { score: bounded, band, reasons };
}

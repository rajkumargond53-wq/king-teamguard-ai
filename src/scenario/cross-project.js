/** Invented dependencies of the synthetic release on other, equally invented projects. */
import { SCENARIO_PROJECT_KEY, scenarioIssues } from './release-crisis.js';

const own = (number) => `${SCENARIO_PROJECT_KEY}-${number}`;
const inner = scenarioIssues.map((issue) => ({ key: issue.key, summary: issue.summary, category: issue.statusCategory, estimateDays: issue.estimateSeconds / 28_800, dueDate: null }));
const outer = [
  { key: 'SYNTH_NET-4', summary: 'Open firewall for new region', category: 'indeterminate', estimateDays: 3, dueDate: '2026-03-12' },
  { key: 'SYNTH_NET-2', summary: 'Approve network design', category: 'new', estimateDays: 2, dueDate: null },
  { key: 'SYNTH_LEGAL-9', summary: 'Sign data processing terms', category: 'new', estimateDays: null, dueDate: null },
  { key: 'SYNTH_LEGAL-1', summary: 'Register legal entity', category: 'done', estimateDays: 4, dueDate: null },
  { key: 'SYNTH_OPS-5', summary: 'Publish support rota', category: 'new', estimateDays: 1, dueDate: null },
];
export const scenarioCrossProject = {
  projectKeys: [SCENARIO_PROJECT_KEY], issues: [...inner, ...outer], complete: true, unread: [],
  edges: [
    ...scenarioIssues.flatMap((issue) => issue.links.filter((link) => link.direction === 'outward').map((link) => [issue.key, link.issueKey])),
    ['SYNTH_NET-2', 'SYNTH_NET-4'], ['SYNTH_NET-4', own(8)], ['SYNTH_LEGAL-9', own(22)], ['SYNTH_LEGAL-1', own(5)],
    // Never returned, as when Jira hides an issue from the reader.
    ['SYNTH_VENDOR-31', own(15)],
    // A deliberate circle: training and the support rota wait for each other.
    [own(21), 'SYNTH_OPS-5'], ['SYNTH_OPS-5', own(21)],
  ],
};

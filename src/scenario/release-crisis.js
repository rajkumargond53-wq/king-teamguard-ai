/**
 * Synthetic release crisis for the Scenario Lab.
 *
 * Everything here is invented: the company, teams, issues and estimates. It
 * exists so a new user can see the whole workflow without Jira data. Nothing in
 * this file is read from, or written to, Jira.
 *
 * The inputs are fixed, so the engine returns the same figures on every run.
 * No result is stored here: forecasts, plans and receipts are always computed.
 */

// Deliberately unlike a real project key (Jira's own suggestions never contain an
// underscore), so a scenario receipt is not mistaken for one from a real project.
export const SCENARIO_PROJECT_KEY = 'SYNTH_LAB';

const key = (number) => `${SCENARIO_PROJECT_KEY}-${number}`;

// Columns: number, summary, team, status, priority, [optimistic, likely, pessimistic]
// business days for the whole task, the issues this one blocks, and for work in
// progress the [optimistic, likely, pessimistic] days its team says are left.
const rows = [
  [1, 'Approve payment provider contract', 'Payments', 'done', 'High', [0.5, 1, 2], [6]],
  [2, 'Freeze ledger schema', 'Data', 'done', 'High', [0.5, 1, 2], [6, 8]],
  [3, 'Provision regional clusters', 'Platform', 'indeterminate', 'Highest', [2, 3, 5], [6, 8, 19], [0.5, 1, 2]],
  [4, 'Rotate signing certificates', 'Identity', 'indeterminate', 'Highest', [1, 2, 4], [5], [0.5, 1, 2]],
  [5, 'Implement token exchange', 'Identity', 'new', 'High', [3, 5, 9], [10]],
  [6, 'Build settlement service', 'Payments', 'indeterminate', 'Highest', [4, 6, 11], [7, 10], [3, 5, 9]],
  [7, 'Add idempotent settlement retries', 'Payments', 'new', 'High', [2, 3, 6], [14]],
  [8, 'Migrate customer ledger', 'Data', 'new', 'High', [3, 5, 10], [9]],
  [9, 'Reconcile migrated balances', 'Data', 'new', 'High', [2, 3, 6], [14, 24]],
  [10, 'Integrate token exchange with checkout', 'Payments', 'new', 'Highest', [2, 3, 5], [11, 12, 15, 25]],
  [11, 'Update iOS checkout', 'Mobile', 'new', 'High', [3, 4, 7], [13, 17]],
  [12, 'Update Android checkout', 'Mobile', 'new', 'High', [3, 4, 8], [17]],
  [13, 'Add dark mode receipts', 'Mobile', 'new', 'Low', [1, 2, 3], []],
  [14, 'Load test settlement path', 'Quality', 'new', 'High', [2, 3, 6], [17, 18]],
  [15, 'Run penetration test', 'Identity', 'new', 'Highest', [3, 4, 6], [16]],
  [16, 'Fix penetration test findings', 'Identity', 'new', 'High', [1, 3, 7], [17, 23]],
  [17, 'Run full regression', 'Quality', 'new', 'High', [3, 4, 7], [26]],
  [18, 'Rehearse regional failover', 'Platform', 'new', 'Medium', [1, 2, 4], [20]],
  [19, 'Build settlement dashboards', 'Platform', 'new', 'Medium', [1, 2, 3], [20]],
  [20, 'Publish operations runbook', 'Platform', 'new', 'Medium', [1, 1, 2], [21, 26]],
  [21, 'Train support agents', 'Support', 'new', 'Medium', [1, 2, 3], [27]],
  [22, 'Prepare merchant notices', 'Support', 'new', 'Medium', [0.5, 1, 2], [27]],
  [23, 'Assemble compliance evidence', 'Payments', 'new', 'High', [2, 3, 5], [26]],
  [24, 'Build fee analytics report', 'Data', 'new', 'Low', [2, 3, 4], []],
  [25, 'Refresh partner sandbox', 'Payments', 'new', 'Low', [1, 2, 4], []],
  [26, 'Cut release candidate', 'Platform', 'new', 'High', [0.5, 1, 2], [27]],
  [27, 'Hold go or no-go review', 'Release', 'new', 'High', [0.25, 0.5, 1], [28]],
  [28, 'Roll out to first region', 'Platform', 'new', 'Highest', [1, 2, 4], []],
];

const statusNames = { done: 'Done', indeterminate: 'In Progress', new: 'To Do' };
const summaries = new Map(rows.map(([number, summary]) => [number, summary]));

/** The same issue shape the live resolvers return. Team names stand in for assignees. */
export const scenarioIssues = rows.map(([number, summary, team, statusCategory, priority, [, likely], blocks]) => ({
  id: `synthetic-${number}`, key: key(number), summary, projectKey: SCENARIO_PROJECT_KEY,
  status: statusNames[statusCategory], statusCategory, priority, issueType: 'Task', assignee: `${team} team`,
  dueDate: null, created: null, updated: null, resolved: statusCategory === 'done' ? scenarioClock() : null,
  estimateSeconds: likely * 28_800,
  links: [
    ...blocks.map((target) => ({ type: 'Blocks', direction: 'outward', issueKey: key(target), summary: summaries.get(target) })),
    ...rows.filter((row) => row[6].includes(number)).map((row) => ({ type: 'Blocks', direction: 'inward', issueKey: key(row[0]), summary: row[1] })),
  ],
}));

/** Triangular durations, labeled so that a receipt shows they are synthetic. */
export const scenarioDurations = Object.fromEntries(rows.map(([number, , , , , [optimisticDays, mostLikelyDays, pessimisticDays]]) => [key(number), {
  kind: 'triangular', optimisticDays, mostLikelyDays, pessimisticDays, source: 'human-estimate', assumptionId: `synthetic-scenario:${key(number)}`,
}]));

/** Remaining work, only where a team recorded it. Other open work has no entry. */
export const scenarioRemaining = Object.fromEntries(rows.filter((row) => row[7]).map(([number, , , , , , , [optimisticDays, mostLikelyDays, pessimisticDays]]) =>
  [key(number), { source: 'synthetic-scenario', optimisticDays, mostLikelyDays, pessimisticDays }]));

// A fixed clock keeps the snapshot, hashes and deadline capacity repeatable.
function scenarioClock() { return '2026-03-02T09:00:00.000Z'; }

export const scenario = {
  id: 'release-crisis-1',
  projectKey: SCENARIO_PROJECT_KEY,
  title: 'Regional payments launch',
  story: 'A synthetic payments company must launch in a new region. Six teams share one release, security work sits on the longest path, and the date was promised before the estimates were known.',
  capturedAt: scenarioClock(),
  deadline: '2026-04-10T23:59:59.000Z',
  targetProbability: 0.75,
  optionalIssueKeys: [key(13), key(24), key(25)],
  // One invented confirmation. The other links that the search tests have none, so
  // the scenario also shows what is held back when nobody has confirmed an overlap.
  confirmedOverlaps: [{ predecessor: key(10), successor: key(15), evidence: 'Synthetic: both teams agreed that testing can start on the finished token exchange.' }],
};

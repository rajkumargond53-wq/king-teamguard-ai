import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { runIssueIntelligence } from './atlassian-intelligence.js';
import { readTeamworkGraphPilot } from './teamwork-graph-pilot.js';
const resolver = new Resolver();

resolver.define('fetchLabels', async (req) => {
  const key = req?.context?.extension?.issue?.key;
  // Issue context is supplied by Forge; still validate its shape before using
  // the value to build a Jira route.
  if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]{0,49}-\d+$/.test(key)) {
    console.warn('Issue label request skipped: invalid issue context');
    throw new Error('Jira issue context is unavailable.');
  }

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=labels`);

  if (!res.ok) throw new Error('Jira labels are unavailable for this account.');
  const data = await res.json();

  const label = data?.fields?.labels;
  if (!Array.isArray(label) || label.some(value => typeof value !== 'string')) throw new Error('Jira returned invalid label data.');

  return [...new Set(label)];
});

resolver.define('readIssueIntelligence', (req) => runIssueIntelligence(req.context));

resolver.define('readTeamworkGraphPilot', readTeamworkGraphPilot);

export const handler = resolver.getDefinitions();

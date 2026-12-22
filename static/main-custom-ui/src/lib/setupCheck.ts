import type { AppState } from '../components/CommandCenter';
import type { ApiFailure, DecisionAnalysisResponseV1, HistoryAnalysis, IssuePage } from '../types';

export type SetupItem = { id: string; title: string; state: 'ready' | 'action' | 'unknown'; detail: string };
type Input = { synthetic: boolean; state: AppState; failure: ApiFailure | null; projects: number; selected: string[]; issuePage: IssuePage | null; analysis: DecisionAnalysisResponseV1 | null; history: HistoryAnalysis | null };

/**
 * What is ready, judged only from replies this page already has. It sends nothing.
 * A thing the page cannot see stays "unknown" instead of being reported as working.
 */
export function checkSetup({ synthetic, state, failure, projects, selected, issuePage, analysis, history }: Input): SetupItem[] {
  if (synthetic) return [{ id: 'scenario', title: 'Synthetic scenario', state: 'ready', detail: 'It needs no Jira data and no setup. Return to Jira data to check your own project.' }];
  const items: SetupItem[] = [];
  items.push(failure ? { id: 'jira', title: 'Jira access', state: 'action', detail: failure.message }
    : state === 'loading' && !projects ? { id: 'jira', title: 'Jira access', state: 'unknown', detail: 'Jira has not answered yet.' }
    : projects ? { id: 'jira', title: 'Jira access', state: 'ready', detail: `Jira returned ${projects} ${projects === 1 ? 'project' : 'projects'} that you can browse.` }
    : { id: 'jira', title: 'Jira access', state: 'action', detail: 'Jira returned no project for your account. Ask a Jira administrator for access.' });
  const count = issuePage?.issues.length ?? 0;
  items.push(!selected.length ? { id: 'issues', title: 'Issues', state: 'action', detail: 'No project is selected.' }
    : !issuePage ? { id: 'issues', title: 'Issues', state: 'unknown', detail: 'No issue page is loaded.' }
    : { id: 'issues', title: 'Issues', state: count ? 'ready' : 'action', detail: count ? `${count} issues are on the loaded page${issuePage.hasMore ? ', and more exist' : ''}.` : 'The selected projects have no issues that you can see.' });
  if (!analysis) items.push({ id: 'estimates', title: 'Estimates and links', state: 'unknown', detail: 'Run an analysis to check them. Missing estimates can be typed in, so history is not needed.' });
  else {
    const missing = analysis.evidence.issues.filter((issue) => issue.durationSource === 'missing').length; const total = analysis.evidence.issues.length;
    items.push({ id: 'estimates', title: 'Estimates', state: missing || !total ? 'action' : 'ready', detail: missing ? `${missing} of ${total} issues have no estimate. Add them in Jira, or type them in the Schedule model.` : total ? `All ${total} issues have an estimate.` : 'There is no issue to estimate.' });
    items.push({ id: 'links', title: 'Blocking links', state: analysis.graph.edgeCount ? 'ready' : 'action', detail: analysis.graph.edgeCount ? `${analysis.graph.edgeCount} links set the order of work.` : 'No “Blocks” link was found, so all work is assumed to run in parallel.' });
  }
  const usable = history ? Object.values(history.forecast.methods).filter((method) => method.state === 'computed').length : 0;
  items.push(history ? { id: 'history', title: 'Delivery history (optional)', state: usable ? 'ready' : 'unknown', detail: usable ? `${usable} historical methods can run.` : 'There is not enough history for a historical forecast. Forecasts from estimates still work.' }
    : { id: 'history', title: 'Delivery history (optional)', state: 'unknown', detail: 'Not read yet. Forecasts from estimates work without it.' });
  items.push({ id: 'rovo', title: 'Rovo agent (optional)', state: 'unknown', detail: 'TeamGuard includes a read-only Rovo agent that can explain an analysis and verify a receipt. This page cannot see whether Rovo is turned on for your site. Look for “TeamGuard Decision Agent” in Rovo chat.' });
  return items;
}

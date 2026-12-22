import type { HistoryAnalysis } from '../types';
import type { DecisionAnalysisResponseV1 } from '../types';

/**
 * How good are the inputs? Each indicator stands alone with its own reason.
 *
 * They are never added up into one score: a weight for "freshness against
 * dependencies" would be an invention. They also say nothing about the chance of
 * delivery, or about how accurate past forecasts were.
 */
export type Level = 'strong' | 'partial' | 'weak' | 'unknown';
export type Indicator = { id: 'estimates' | 'dependencies' | 'history' | 'freshness' | 'missing'; title: string; level: Level; reason: string; /** What would improve it. Null when nothing is needed. */ improve: string | null };
export const FRESH_HOURS = 24;
export const STALE_HOURS = 72;
const list = (keys: string[]) => keys.length > 3 ? `${keys.slice(0, 3).join(', ')} and ${keys.length - 3} more` : keys.join(', ');
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export function assessEvidence(analysis: DecisionAnalysisResponseV1 | null, history: HistoryAnalysis | null, now = Date.now()): Indicator[] {
  if (!analysis) return [];
  const { issues, dependencies } = analysis.evidence; const total = issues.length;
  const synthetic = analysis.evidenceSource === 'synthetic-scenario';
  const missing = issues.filter((issue) => issue.durationSource === 'missing').map((issue) => issue.key);
  // A range with equal ends is a single guess. It carries no uncertainty.
  const ranged = issues.filter((issue) => issue.durationDays && issue.durationDays.optimisticDays < issue.durationDays.pessimisticDays).length;
  const result: Indicator[] = [];

  result.push(!total ? { id: 'estimates', title: 'Estimates', level: 'unknown', reason: 'No issue was analyzed.', improve: 'Select a project with issues.' }
    : missing.length ? { id: 'estimates', title: 'Estimates', level: 'weak', reason: `${plural(missing.length, 'issue')} of ${total} ${missing.length === 1 ? 'has' : 'have'} no estimate.`, improve: `Add an estimate to ${list(missing)}.` }
    : ranged === total ? { id: 'estimates', title: 'Estimates', level: 'strong', reason: `All ${total} issues have an optimistic, likely and pessimistic value${synthetic ? '. The values are synthetic' : ''}.`, improve: null }
    : { id: 'estimates', title: 'Estimates', level: 'partial', reason: `${total - ranged} of ${total} issues have a single value, so their uncertainty is not modeled.`, improve: 'Enter a range for the issues on the critical path first.' });

  const linked = new Set(dependencies.flatMap((edge) => [edge.predecessor, edge.successor]));
  const loose = issues.filter((issue) => !linked.has(issue.key)).map((issue) => issue.key);
  const cycles = analysis.graph.cycleComponents.length; const share = total ? linked.size / total : 0;
  result.push(cycles || analysis.validationIssues.some((issue) => issue.code === 'MISSING_ENDPOINT')
    ? { id: 'dependencies', title: 'Dependencies', level: 'weak', reason: cycles ? `${plural(cycles, 'circular dependency').replace(/ys$/, 'ies')} found, so no order is possible.` : 'Some links lead to issues outside this selection.', improve: cycles ? 'Remove one link from each circle.' : 'Add the missing projects to the selection.' }
    : !total || !dependencies.length ? { id: 'dependencies', title: 'Dependencies', level: total > 1 ? 'weak' : 'unknown', reason: 'No blocking link exists, so all work is assumed to run in parallel.', improve: 'Add “Blocks” links between issues that must wait.' }
    : { id: 'dependencies', title: 'Dependencies', level: share >= 0.8 ? 'strong' : 'partial', reason: `${linked.size} of ${total} issues have a blocking link. TeamGuard cannot tell whether a link is missing.`, improve: loose.length ? `Check whether ${list(loose)} really ${loose.length === 1 ? 'stands' : 'stand'} alone.` : null });

  const coverage = history?.forecast.coverage; const usable = history ? (['cycleTime', 'throughput', 'hybrid'] as const).filter((method) => history.forecast.methods[method].state === 'computed').length : 0;
  result.push(!history ? { id: 'history', title: 'Delivery history', level: 'unknown', reason: 'The history has not been read.', improve: 'Read the delivery history under History & accuracy.' }
    : { id: 'history', title: 'Delivery history', level: usable >= 2 ? 'strong' : usable === 1 ? 'partial' : 'weak', reason: `${plural(coverage!.completed, 'finished issue')} with usable dates. ${usable ? `${usable} of 3 historical methods could run.` : 'No historical method could run.'}`, improve: usable >= 2 ? null : 'Move issues through an in-progress status when work really starts and ends.' });

  // Scenario time stands still on purpose, so its age means nothing.
  const hours = (now - Date.parse(analysis.capturedAt)) / 3_600_000;
  result.push(synthetic ? { id: 'freshness', title: 'Freshness', level: 'unknown', reason: 'The synthetic snapshot has a fixed date, so its age has no meaning.', improve: null }
    : { id: 'freshness', title: 'Freshness', level: hours <= FRESH_HOURS ? 'strong' : hours <= STALE_HOURS ? 'partial' : 'weak', reason: hours < 1 ? 'Jira was read less than an hour ago.' : `Jira was read ${plural(Math.floor(hours), 'hour')} ago.`, improve: hours <= FRESH_HOURS ? null : 'Run the analysis again.' });

  const gaps = [analysis.retrieval.state !== 'complete' && 'Jira returned only part of the work', !analysis.evidence.deadline && 'no deadline is set', missing.length > 0 && `${plural(missing.length, 'estimate')} missing`,
    (analysis.remaining?.counts.assumed ?? 0) > 0 && `${plural(analysis.remaining!.counts.assumed, 'open issue')} without a remaining estimate`].filter(Boolean) as string[];
  result.push({ id: 'missing', title: 'Missing inputs', level: !gaps.length ? 'strong' : analysis.retrieval.state !== 'complete' || missing.length ? 'weak' : 'partial', reason: gaps.length ? `${gaps.join('; ').replace(/^./, (letter) => letter.toUpperCase())}.` : 'Nothing that the model asks for is missing.', improve: gaps.length ? `Complete the missing inputs: ${gaps.join('; ')}.` : null });
  return result;
}

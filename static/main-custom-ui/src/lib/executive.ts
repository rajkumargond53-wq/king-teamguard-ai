import type { DecisionAnalysisResponseV1, IssuePage, JiraIssue } from '../types';
import type { WorkspaceId } from './workspaces';
import { percentText } from '../../../../src/quant/interpretation';
import { buildRecoveryView, percent, signed } from './recoveryView';
import { scoreIssue, type RiskAssessment } from './risk';

/**
 * Executive view-model. This file selects and phrases values that Jira or the
 * quantitative engine already returned. It adds no scoring, no forecasting and
 * no defaults: anything the engine did not produce stays null.
 */
export type Tone = 'critical' | 'warning' | 'positive' | 'neutral';

export type ExecutiveBrief = {
  health: { label: string; tone: Tone; basis: string };
  summary: string[];
  forecast: { p50Days: number; p80Days: number; p95Days: number; deadlineProbability: number | null; deadline: string | null; runCount: number; caution: string | null } | null;
  criticalTasks: Array<{ key: string; summary: string; durationDays: number; open: boolean | null }>;
  projectDurationDays: number | null;
  evidence: { label: string; tone: Tone; capturedAt: string | null; retrieval: string | null; jiraEstimates: number; userAssumptions: number; syntheticEstimates: number; missingEstimates: number; warnings: number };
  nextAction: { title: string; detail: string; source: string; cta: string | null; target: WorkspaceId | 'projects' | 'analyze' | null;
    /** View to open inside the target workspace. */
    view?: string };
};

type PolicyResult = {
  policyRecommendation?: { id: string; outcome: string; requiresHumanApproval: boolean } | null;
  policyFrontier?: { state: string };
};

const isOpen = (issue: JiraIssue) => issue.statusCategory !== 'done' && issue.resolved === null;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
/** Keep long key lists readable without hiding that more exist. */
const listKeys = (keys: string[]) => keys.length > 3 ? `${keys.slice(0, 3).join(', ')} and ${keys.length - 3} more` : keys.join(', ');

function describeHealth(issuePage: IssuePage | null): ExecutiveBrief['health'] {
  if (!issuePage || issuePage.issues.length === 0) return { label: 'Not assessed', tone: 'neutral', basis: 'Health needs at least one issue returned by Jira.' };
  const open = issuePage.issues.filter(isOpen);
  const scope = issuePage.hasMore || issuePage.pageIndex > 0 ? `page ${issuePage.pageIndex + 1} only` : 'the issues shown';
  if (!open.length) return { label: 'No open work', tone: 'positive', basis: `Every issue is done. Based on ${scope}.` };
  const bands = new Set<RiskAssessment['band']>(open.map((issue) => scoreIssue(issue).band));
  const basis = `Highest risk signal among open issues. Based on ${scope}.`;
  if (bands.has('Critical') || bands.has('High')) return { label: 'Needs attention', tone: 'critical', basis };
  if (bands.has('Watch')) return { label: 'Monitor', tone: 'warning', basis };
  return { label: 'No elevated signals', tone: 'positive', basis };
}

function describeEvidence(analysis: DecisionAnalysisResponseV1 | null): ExecutiveBrief['evidence'] {
  if (!analysis) return { label: 'No current analysis', tone: 'neutral', capturedAt: null, retrieval: null, jiraEstimates: 0, userAssumptions: 0, syntheticEstimates: 0, missingEstimates: 0, warnings: 0 };
  const count = (source: string) => analysis.evidence.issues.filter((issue) => issue.durationSource === source).length;
  const labels: Record<DecisionAnalysisResponseV1['state'], [string, Tone]> = {
    complete: ['Complete', 'positive'],
    partial: ['Partial retrieval', 'warning'],
    empty: ['No issues to analyze', 'neutral'],
    'invalid-input': ['Schedule cannot be computed', 'critical'],
    'insufficient-evidence': ['Estimates missing', 'warning'],
  };
  const [label, tone] = labels[analysis.state];
  return { label, tone, capturedAt: analysis.capturedAt, retrieval: `${plural(analysis.retrieval.issueCount, 'issue')} · ${analysis.retrieval.state}`, jiraEstimates: count('jira-original-estimate'), userAssumptions: count('human-estimate'), syntheticEstimates: count('synthetic-scenario'), missingEstimates: count('missing'), warnings: analysis.validationIssues.length };
}

function recommend(projectKeys: string[], issuePage: IssuePage | null, analysis: DecisionAnalysisResponseV1 | null, tasks: ExecutiveBrief['criticalTasks'], targetProbability: number | null): ExecutiveBrief['nextAction'] {
  if (!projectKeys.length) return { title: 'Choose a project', detail: 'Select up to five Jira projects you can browse.', source: 'Setup', cta: 'Select a project', target: 'projects' };
  if (!analysis) {
    if (issuePage?.retrievalState === 'empty') return { title: 'Add issues to this project', detail: 'Jira returned no issues for this selection, so there is nothing to analyze.', source: 'Jira retrieval', cta: 'Select another project', target: 'projects' };
    return { title: 'Run the quantitative analysis', detail: 'No current result exists for this selection. The analysis reads Jira with your permissions and does not write to it.', source: 'Setup', cta: 'Run analysis', target: 'analyze' };
  }
  if (analysis.graph.cycleComponents.length) return { title: 'Resolve the circular dependency', detail: `These issues block each other: ${listKeys(analysis.graph.cycleComponents[0])}. A schedule needs a start point.`, source: 'Dependency graph', cta: 'Review dependencies', target: 'decision-lab' };
  if (analysis.state === 'partial') return { title: 'Narrow the project selection', detail: 'Jira returned only part of the work, so no release forecast was produced.', source: 'Jira retrieval', cta: 'Change projects', target: 'projects' };
  if (analysis.state === 'empty') return { title: 'Add issues to this project', detail: 'The analysis found no issues in this selection.', source: 'Jira retrieval', cta: 'Select another project', target: 'projects' };
  if (analysis.state === 'insufficient-evidence') {
    const missing = analysis.evidence.issues.filter((issue) => issue.durationSource === 'missing').map((issue) => issue.key);
    return { title: missing.length ? `Estimate ${plural(missing.length, 'issue')}` : 'Complete the duration evidence', detail: missing.length ? `No original estimate exists for ${listKeys(missing)}. Add estimates in Jira or supply scenario durations.` : 'The engine reported insufficient duration evidence.', source: 'Evidence check', cta: 'Add durations', target: 'decision-lab' };
  }
  if (analysis.state !== 'complete') return { title: 'Review the validation issues', detail: analysis.validationIssues[0]?.message ?? 'The engine could not compute this schedule.', source: 'Evidence check', cta: 'Review evidence', target: 'decision-lab' };

  const recovery = buildRecoveryView(analysis);
  const plan = recovery?.plan;
  if (plan) return { title: plan.label, detail: `${plan.probabilityPoints === null ? `P80 finish ${signed(plan.p80Change)} days.` : `Chance of meeting the deadline: ${percent(recovery.baseline.outcome.deadlineProbability)} to ${percent(plan.outcome.deadlineProbability)}.`} ${plan.policy.outcome === 'REQUIRE_DUAL_APPROVAL' ? 'It needs two approvals.' : 'It needs human approval.'}`, source: 'Release Rescue', cta: 'Review the change', target: 'decision-lab', view: 'rescue' };
  if (recovery?.heldBack) return { title: 'Confirm whether work can overlap', detail: `“${recovery.heldBack.label}” would meet your limits, but nobody has recorded why that work can overlap.`, source: 'Release Rescue', cta: 'Review the link', target: 'decision-lab', view: 'rescue' };
  if (recovery?.baselineRecommended) return { title: recovery.decision.title, detail: recovery.decision.reason, source: 'Release Rescue', cta: 'See the tested changes', target: 'decision-lab', view: 'rescue' };
  const decision = analysis.phase4a?.result as PolicyResult | null | undefined;
  if (decision?.policyRecommendation) {
    const { id, outcome, requiresHumanApproval } = decision.policyRecommendation;
    const approval = outcome === 'REQUIRE_DUAL_APPROVAL' ? 'It needs two approvals.' : requiresHumanApproval ? 'It needs human approval.' : 'It is a proposal only.';
    return { title: `Review ${id === 'baseline' ? 'the baseline plan' : id}`, detail: `The bounded optimizer found this policy-admissible plan. ${approval}`, source: 'Decision optimizer', cta: 'Compare proposals', target: 'decision-lab' };
  }
  if (decision && 'policyRecommendation' in decision) return { title: 'Revisit the policy limits', detail: decision.policyFrontier?.state === 'partial' ? 'No evaluated alternative met the policy, and the candidate search is incomplete.' : 'No evaluated alternative met the policy you set.', source: 'Decision optimizer', cta: 'Adjust constraints', target: 'decision-lab', ...(recovery ? { view: 'rescue' } : {}) };

  const probability = analysis.monteCarlo?.deadlineSuccessProbability ?? null;
  if (!decision && probability !== null && targetProbability !== null && probability < targetProbability) return { title: 'Find recovery options', detail: `${percent(probability)} of runs meet the deadline. Your target is ${percentText(targetProbability)}.`, source: 'Deadline forecast', cta: 'Open Release Rescue', target: 'decision-lab', view: 'rescue' };

  const focus = tasks.find((task) => task.open !== false);
  return focus
    ? { title: `Protect ${focus.key}`, detail: `${focus.summary}. It is ${focus.open ? 'the first open task' : 'the first task'} on the critical path, so a delay there moves the modeled finish.`, source: 'Critical path', cta: 'Test scenarios', target: 'decision-lab' }
    : { title: 'Compare bounded proposals', detail: 'The schedule is computed. Evaluate alternatives against your policy limits.', source: 'Quantitative analysis', cta: 'Open proposals', target: 'decision-lab' };
}

export function buildExecutiveBrief({ projectKeys, issuePage, analysis, targetProbability = null }: { targetProbability?: number | null; projectKeys: string[]; issuePage: IssuePage | null; analysis: DecisionAnalysisResponseV1 | null }): ExecutiveBrief {
  const complete = analysis?.state === 'complete' && analysis.retrieval.state === 'complete' ? analysis : null;
  const cpm = complete?.cpm?.state === 'computed' ? complete.cpm : null;
  const simulation = complete?.monteCarlo?.state === 'computed' && complete.monteCarlo.completionDays ? complete.monteCarlo : null;
  const pageIssues = new Map(issuePage?.issues.map((issue) => [issue.key, issue]) ?? []);
  const summaries = new Map(complete?.evidence.issues.map((issue) => [issue.key, issue.summary]) ?? []);

  // The engine marks critical nodes. Sorting by its own start times only fixes reading order.
  const criticalTasks = (cpm?.nodeTimings ?? []).filter((node) => node.critical)
    .sort((a, b) => a.earliestStartDays - b.earliestStartDays || a.issueKey.localeCompare(b.issueKey))
    .map((node) => {
      const issue = pageIssues.get(node.issueKey);
      return { key: node.issueKey, summary: summaries.get(node.issueKey) ?? 'Jira issue', durationDays: node.earliestFinishDays - node.earliestStartDays, open: issue ? isOpen(issue) : null };
    });

  const forecast = simulation && {
    ...simulation.completionDays!,
    deadlineProbability: simulation.deadlineSuccessProbability,
    deadline: complete!.evidence.deadline,
    runCount: simulation.runCount,
    caution: complete!.validationIssues.find((issue) => issue.code === 'DURATION_UNCERTAINTY_NOT_MODELED')?.message ?? null,
  };

  const summary: string[] = [];
  if (issuePage?.issues.length) {
    const open = issuePage.issues.filter(isOpen);
    const elevated = open.filter((issue) => ['Critical', 'High'].includes(scoreIssue(issue).band)).length;
    summary.push(`${open.length} of ${plural(issuePage.issues.length, 'issue')} shown ${open.length === 1 ? 'is' : 'are'} open, and ${elevated} ${elevated === 1 ? 'carries' : 'carry'} high or critical risk signals.`);
  }
  if (forecast) summary.push(`The model finishes within ${forecast.p80Days.toFixed(1)} business days in 80% of ${forecast.runCount.toLocaleString('en-US')} simulated runs.`);
  if (forecast && forecast.deadlineProbability !== null) summary.push(`It meets the supplied deadline in ${(forecast.deadlineProbability * 100).toFixed(1)}% of runs.`);
  const remaining = analysis?.remaining;
  if (remaining?.completionDays) summary.push(`Counting only open work, 80% of runs finish within ${remaining.completionDays.p80Days.toFixed(1)} business days${remaining.deadlineSuccessProbability === null ? '' : ` and ${percent(remaining.deadlineSuccessProbability)} meet the deadline`}.`);
  if (criticalTasks.length) summary.push(`${plural(criticalTasks.length, 'task')} ${criticalTasks.length === 1 ? 'has' : 'have'} no schedule slack.`);
  if (!forecast) summary.push(analysis ? 'The current evidence does not support a release forecast.' : 'No forecast is available until an analysis runs.');

  return { health: describeHealth(issuePage), summary, forecast, criticalTasks, projectDurationDays: cpm?.projectDurationDays ?? null, evidence: describeEvidence(analysis), nextAction: recommend(projectKeys, issuePage, analysis, criticalTasks, targetProbability) };
}

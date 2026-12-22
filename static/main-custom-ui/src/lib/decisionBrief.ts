import type { DecisionAnalysisResponseV1 } from '../types';
import { percentText } from '../../../../src/quant/interpretation';
import { buildRecoveryView, deadlineBasis, deadlineMove, percent, signed, type RecoveryView } from './recoveryView';

/** The last check of the receipt that belongs to the analysis on screen. */
export type ReceiptStatus = { status: 'loading' | 'verified' | 'tampered' | 'invalid' | 'unsupported-version' | 'failed'; reason?: string } | null;
const receiptLines: Record<NonNullable<ReceiptStatus>['status'], string> = {
  loading: 'The forecast receipt is being checked now. No result is known yet.',
  verified: 'The forecast receipt was verified by recalculating it.',
  tampered: 'WARNING: the forecast receipt failed its integrity check. Do not rely on this forecast until it is calculated again.',
  invalid: 'The forecast receipt could not be read, so it proves nothing.',
  'unsupported-version': 'The forecast receipt uses a version that this release cannot check.',
  failed: 'The last receipt check did not finish, so the receipt is not verified.',
};

export type DecisionBrief = {
  happened: string[]; matters: string[]; action: { title: string; points: string[] }; evidence: string[];
  view: RecoveryView | null; synthetic: boolean;
};

/** Phrase verified engine output for a decision maker. Missing results stay missing. */
export function buildDecisionBrief(analysis: DecisionAnalysisResponseV1 | null, verification: boolean | ReceiptStatus): DecisionBrief | null {
  const checked: ReceiptStatus = typeof verification === 'boolean' ? verification ? { status: 'verified' } : null : verification;
  if (analysis?.state !== 'complete' || analysis.retrieval.state !== 'complete' || analysis.monteCarlo?.state !== 'computed' || !analysis.monteCarlo.completionDays || analysis.cpm?.state !== 'computed') return null;
  const { monteCarlo, cpm, graph, evidence } = analysis;
  const { p50Days, p80Days, p95Days } = monteCarlo.completionDays!;
  const probability = monteCarlo.deadlineSuccessProbability;
  const view = buildRecoveryView(analysis);
  const synthetic = analysis.evidenceSource === 'synthetic-scenario';
  const critical = cpm.nodeTimings.filter((node) => node.critical).length;
  const date = evidence.deadline?.slice(0, 10);

  const happened = [`TeamGuard analyzed ${graph.nodeCount} ${synthetic ? 'synthetic' : 'Jira'} issues and ${graph.edgeCount} blocking links.`,
    probability === null ? `No deadline was set. Half of the simulated runs finish within ${p50Days.toFixed(1)} business days.` : `${percent(probability)} of simulated runs meet the ${date} deadline.`];
  const remaining = analysis.remaining?.state === 'complete' ? analysis.remaining : null;
  const matters = [`Planning for an 80% chance means allowing ${p80Days.toFixed(1)} business days. The median is ${p50Days.toFixed(1)} and the P95 is ${p95Days.toFixed(1)}.`,
    `${critical} ${critical === 1 ? 'task has' : 'tasks have'} no slack in the planned schedule. A delay to ${critical === 1 ? 'it' : 'any of them'} moves the planned finish.`];
  if (view && view.target !== null && probability !== null) matters.push(probability < view.target ? `That is ${((view.target - probability) * 100).toFixed(1)} points below the ${percentText(view.target)} target.` : `That meets the ${percentText(view.target)} target.`);
  if (remaining?.completionDays) {
    const left = remaining.deadlineSuccessProbability;
    matters.push(`Open work alone needs ${remaining.completionDays.p80Days.toFixed(1)} business days at P80${left === null ? '' : `, and ${percent(left)} of those runs meet the deadline`}. The other figures here use the total modeled schedule, which also counts finished work.`);
    if (view?.target != null && probability !== null && left !== null && probability < view.target && left >= view.target) matters.push('Counting only open work, the plan already meets the target. Check the remaining estimates before changing the plan.');
    if (remaining.counts.assumed) matters.push(`${remaining.counts.assumed} open ${remaining.counts.assumed === 1 ? 'issue has' : 'issues have'} no remaining estimate and counted in full, so the open work may be overstated.`);
  }
  if (evidence.issues.every((issue) => !issue.durationDays || issue.durationDays.optimisticDays === issue.durationDays.pessimisticDays)) matters.push('Every duration is a single estimate, so the range does not show real uncertainty.');

  let action: DecisionBrief['action'];
  if (!view) action = { title: 'Compare recovery options', points: ['No change has been tested yet, so there is no recommendation.'] };
  else if (view.plan) {
    const together = view.plan.intervention?.kind === 'combined'; const moved = deadlineMove(view.plan.intervention);
    const { label, probabilityPoints, p80Change, tradeOff, outcome, policy, costImpact } = view.plan;
    action = { title: `${together ? 'Review these changes together' : 'Review this change'}: ${label}`, points: [
      probabilityPoints === null ? `The P80 finish changes by ${signed(p80Change)} days.` : `The chance of meeting the deadline goes from ${percent(view.baseline.outcome.deadlineProbability)} to ${percent(outcome.deadlineProbability)} (${signed(probabilityPoints)} points).`,
      ...(together ? ['This result was simulated with every change applied at once. It is not a sum of separate effects.'] : []),
      ...(moved ? [`The date moves by ${moved} business ${moved === 1 ? 'day' : 'days'}. Against the original date the chance is ${percent(view.plan.originalDeadlineProbability ?? null)}.`] : []),
      ...(moved && deadlineBasis(view.plan, view.target).meetsOriginal === false ? ['It meets your target only with the later date. It does not meet it on the original date.'] : []),
      ...(view.decision.note ? [view.decision.note] : []), tradeOff, costImpact === null ? 'Cost was not assessed.' : 'Review the supplied cost evidence.',
      policy.outcome === 'REQUIRE_DUAL_APPROVAL' ? 'Two people must approve it.' : 'One person must approve it.'] };
  } else if (view.heldBack) action = { title: 'Confirm whether this work can overlap', points: [
    `“${view.heldBack.label}” would meet your limits, ${view.heldBack.outcome.deadlineProbability === null ? `with a P80 finish of ${view.heldBack.outcome.p80Days.toFixed(1)} days` : `at ${percent(view.heldBack.outcome.deadlineProbability)}`}. It is not recommended, because nobody has recorded why ${view.heldBack.needsConfirmation.map((link) => `${link.successor} can start before ${link.predecessor} finishes`).join(', or why ')}.`,
    'Ask both teams. If the overlap is possible, record the reason in Release Rescue and search again.'] };
  else if (view.baselineRecommended) action = { title: 'Keep the current plan', points: [view.decision.reason, ...(view.optional ? [`“${view.optional.label}” would still improve the result. It is optional, and it is not a recommendation.`] : [])] };
  else action = { title: 'Decide on the target, scope or date', points: ['No tested change meets your limits.', view.closest ? `The closest result is “${view.closest.label}”${view.closest.outcome.deadlineProbability === null ? '' : `, at ${percent(view.closest.outcome.deadlineProbability)}`}. It is not a recommendation.` : 'None of the tested changes improves the modeled finish.'] };

  if (view?.policy) action.points.push(...view.policy.sentences);
  const sources = (source: string) => evidence.issues.filter((issue) => issue.durationSource === source).length;
  const receipt = analysis.phase3b?.mode === 'receipt' && Boolean(analysis.phase3b.result);
  if (view) matters.push(`${view.search.label}: ${view.search.detail}`);
  return { happened, matters, action, view, synthetic, evidence: [
    synthetic ? 'All inputs are synthetic. This is not Jira evidence.' : `Snapshot taken ${analysis.capturedAt} with your Jira permissions.`,
    `${monteCarlo.runCount.toLocaleString('en-US')} simulated runs with seed ${monteCarlo.seed}. The same inputs give the same result.`,
    synthetic ? `${sources('synthetic-scenario')} synthetic estimates and ${sources('human-estimate')} entered by you.` : `${sources('jira-original-estimate')} Jira estimates and ${sources('human-estimate')} entered by you.`,
    ...(view?.policy ? [`${view.policy.summary.coverage} ${view.policy.summary.conflicts}`] : []),
    receipt ? checked ? receiptLines[checked.status] : 'A forecast receipt exists. It has not been verified in this session.' : 'No receipt has been created for this analysis.',
  ] };
}

export function briefToText(brief: DecisionBrief, scope: string): string {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join('\n');
  return [`TeamGuard decision brief: ${scope}${brief.synthetic ? ' (SYNTHETIC DATA, NOT JIRA)' : ''}`, `What happened?\n${list(brief.happened)}`, `Why does it matter?\n${list(brief.matters)}`, `What should management do?\n${brief.action.title}\n${list(brief.action.points)}`, `What evidence supports the decision?\n${list(brief.evidence)}`, 'Model results are not delivery commitments.'].join('\n\n');
}

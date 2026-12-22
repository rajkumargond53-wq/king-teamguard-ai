import { changeCount, deadlineMove, percentText, type Interpretation } from '../../../../src/quant/interpretation';
import { decide, type VerdictPolicy, type VerdictResult } from '../../../../src/quant/verdict';
import type { DecisionAnalysisResponseV1, HistoryAnalysis } from '../types';
import type { ReceiptStatus } from './decisionBrief';
import { assessEvidence, type Indicator } from './evidenceQuality';
import { buildRecoveryView, deadlineBasis, percent, type Alternative, type RecoveryView } from './recoveryView';

export type Rejected = { id: string; label: string; probability: number | null; p80Days: number; reason: string };
export type ExecutiveDecision = VerdictResult & {
  /** Null until a recovery search has run with the same required chance. */
  interpretation: Interpretation | null;
  probability: number | null; target: number | null; deadline: string | null;
  view: RecoveryView | null; plan: Alternative | null;
  rejected: Rejected[]; rejectedCount: number; limitations: string[]; improve: string[]; approval: string; indicators: Indicator[];
};
type Information = { issueEVPPI?: Array<{ issueKey: string; evppi: number | null }> } | undefined;
const SHOWN = 5;

/** One honest reason per plan, taken from the engine's own result. */
export function whyNot(plan: Alternative, view: RecoveryView, frontier: Set<string>): string {
  const basis = deadlineBasis(plan, view.target);
  if (!plan.meetsPolicy) return view.target !== null && basis.proposed !== null && basis.proposed < view.target ? `Reaches ${percent(basis.proposed)}, below the required ${percentText(view.target)}.` : plan.policy.reasons[0] ?? 'It does not meet your limits.';
  if (plan.needsConfirmation.length) return `Nobody has recorded why ${plan.needsConfirmation.map((link) => `${link.successor} can start before ${link.predecessor} finishes`).join(', or why ')}.`;
  if (basis.moved && basis.meetsOriginal === false) return 'It meets the required chance only on a later date.';
  if (view.baselineRecommended) return view.decision.reason;
  const chosen = view.plan;
  if (plan.intervention?.kind === 'combined') {
    if (!chosen) return view.combined?.withheldReason ?? 'No combination is recommended.';
    if (chosen.intervention?.kind !== 'combined') return 'A single change already meets your limits, so a combination is not needed.';
    // The same order the engine uses in chooseCombination: keep the date, then ask
    // for the fewest changes, then take the better schedule.
    if (deadlineMove(plan.intervention) > 0 && deadlineMove(chosen.intervention) === 0) return 'It meets your limits, but it moves the deadline. The chosen plan keeps the date.';
    const [size, fewest] = [plan, chosen].map((item) => changeCount(item.intervention));
    if (size > fewest) return `It meets your limits, but it needs ${size} changes. The chosen plan needs ${fewest}.`;
    return 'It meets your limits with as many changes, but the chosen plan has the better schedule.';
  }
  if (chosen?.intervention?.kind === 'combined') return 'It meets your limits, but a combination that keeps the date ranks first.';
  // Only single changes are compared on every measure. Combinations never are.
  return frontier.has(plan.id) ? 'It meets your limits, but another plan ranks higher under your priorities.' : 'It meets your limits, but another single change is at least as good on every measure.';
}

export function buildExecutiveDecision(analysis: DecisionAnalysisResponseV1 | null, receipt: ReceiptStatus, policy: VerdictPolicy, history: HistoryAnalysis | null, now = Date.now()): ExecutiveDecision | null {
  if (!analysis) return null;
  const view = buildRecoveryView(analysis); const complete = analysis.state === 'complete' && analysis.retrieval.state === 'complete';
  const synthetic = analysis.evidenceSource === 'synthetic-scenario';
  const probability = complete ? analysis.monteCarlo?.deadlineSuccessProbability ?? null : null;
  // The search ran with its own target. Its plan answers the policy only while both agree.
  // Compare with the search option itself: without a deadline the view hides the target.
  const matches = view !== null && analysis.recovery!.options.targetProbability === policy.goProbability;
  const plan = matches ? view.plan : null; const interpretation = matches ? view.decision : null;
  const verdict = decide({
    analysisState: complete ? 'complete' : analysis.state === 'complete' ? analysis.retrieval.state : analysis.state, deadline: analysis.evidence.deadline, probability, runCount: analysis.monteCarlo?.runCount ?? 0,
    ageHours: synthetic ? null : (now - Date.parse(analysis.capturedAt)) / 3_600_000,
    receipt: receipt?.status === 'verified' ? 'verified' : receipt && ['tampered', 'invalid'].includes(receipt.status) ? 'rejected' : 'unchecked',
    plan: plan && { label: plan.label, originalProbability: deadlineBasis(plan, view!.target).original, moved: deadlineBasis(plan, view!.target).moved }, searched: matches,
  }, policy);

  const result = analysis.phase4a?.result as { pareto?: Array<{ id: string }>; information?: Information & { actionable?: Information } } | undefined;
  const frontier = new Set(result?.pareto?.map((item) => item.id) ?? []);
  const others = view ? [...view.alternatives, ...view.combined?.plans ?? []].filter((item) => item.id !== plan?.id) : [];
  // Highest chance first. Without a deadline there is no chance, so earliest finish first.
  const ordered = [...others].sort((a, b) => (b.outcome.deadlineProbability ?? 0) - (a.outcome.deadlineProbability ?? 0) || a.outcome.p80Days - b.outcome.p80Days || (a.id < b.id ? -1 : 1));
  const indicators = assessEvidence(analysis, history, now);

  // What to find out next. Information value comes first when the engine returned
  // it. Otherwise name the open tasks that are most often critical.
  const worth = (result?.information?.actionable?.issueEVPPI ?? result?.information?.issueEVPPI ?? []).filter((item) => (item.evppi ?? 0) > 0).slice(0, 3);
  const ranges = new Map(analysis.evidence.issues.map((issue) => [issue.key, issue.durationDays]));
  const critical = analysis.recovery?.criticality.state === 'computed' ? analysis.recovery.criticality.items.filter((item) => { const range = ranges.get(item.issueKey); return item.criticalityIndex >= 0.5 && range && range.pessimisticDays > range.optimisticDays; }).slice(0, 3) : [];
  const improve = [
    ...(worth.length ? [`A firmer estimate for ${worth.map((item) => item.issueKey).join(', ')} is most likely to change the choice. This comes from the information value calculation.`]
      : critical.length ? [`Check the estimates of ${critical.map((item) => `${item.issueKey} (${ranges.get(item.issueKey)!.optimisticDays} to ${ranges.get(item.issueKey)!.pessimisticDays} days)`).join(', ')}. They have no slack in at least half of the runs.`] : []),
    ...(view?.heldBack ? [`Ask both teams whether ${view.heldBack.needsConfirmation.map((link) => `${link.successor} can start before ${link.predecessor} finishes`).join(', and whether ')}.`] : []),
    ...indicators.filter((item) => item.level !== 'strong' && item.improve).map((item) => item.improve!),
  ];
  const limitations = [
    ...(synthetic ? ['All inputs are synthetic. This verdict is a demonstration.'] : []), ...verdict.cautions,
    ...(view && !matches ? ['The recovery search used a different required chance. Search again to use its plans in this verdict.'] : []),
    ...(view && view.search.state !== 'complete' ? [view.search.detail] : []),
    ...indicators.filter((item) => item.level === 'weak' || item.level === 'partial').map((item) => item.reason),
    'The chance uses the total modeled schedule, which counts finished work in full.',
    ...(history?.accuracy.state === 'computed' && !synthetic ? [] : ['Past accuracy has not been shown for this project.']),
  ];
  return {
    ...verdict, interpretation, probability, target: policy.goProbability, deadline: analysis.evidence.deadline?.slice(0, 10) ?? null, view, plan, indicators,
    rejected: view ? ordered.slice(0, SHOWN).map((item) => ({ id: item.id, label: item.label, probability: item.outcome.deadlineProbability, p80Days: item.outcome.p80Days, reason: whyNot(item, view, frontier) })) : [], rejectedCount: others.length,
    limitations: [...new Set(limitations)], improve: [...new Set(improve)],
    approval: plan ? plan.policy.outcome === 'REQUIRE_DUAL_APPROVAL' ? 'Two people must approve the plan.' : 'One person must approve the plan.' : 'No plan is put forward, so nothing needs approval.',
  };
}

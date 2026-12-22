import { unpackReview } from '../../../../src/quant/policy-pack';
import type { DecisionLabController } from '../components/useDecisionLab';

export type LineageStep = { title: string; value: string | null | undefined; detail: string };

/** The identifiers the engine recorded. A missing one stays visible as a gap. */
export function evidenceLineage(lab: Pick<DecisionLabController, 'visibleAnalysis' | 'currentReceipt' | 'scenario'>): LineageStep[] {
  const { visibleAnalysis: analysis, currentReceipt } = lab;
  const decision = analysis?.phase4a?.result as { evidence?: { digest: string; hashKind: string } } | null | undefined;
  const policy = unpackReview(analysis?.recovery?.policy);
  return [
    { title: lab.scenario ? 'Synthetic snapshot' : 'Jira snapshot', value: analysis && analysis.capturedAt, detail: analysis ? `${analysis.retrieval.issueCount} issues · ${analysis.retrieval.state} retrieval` : 'No analysis for this selection yet.' },
    { title: 'Canonical input SHA-256', value: analysis?.inputHash, detail: 'Identifies the issues, dependencies, durations and deadline that were analyzed.' },
    { title: 'Monte Carlo result SHA-256', value: analysis?.monteCarlo?.resultHash, detail: analysis?.monteCarlo ? `Seed ${analysis.monteCarlo.seed} · ${analysis.monteCarlo.runCount} runs` : 'No simulation result is available.' },
    { title: 'Decision evidence digest', value: decision?.evidence?.digest, detail: decision?.evidence?.hashKind ?? 'Evaluate bounded proposals in the Decision Lab to produce this digest.' },
    ...(policy ? [{ title: 'Policy check SHA-256', value: policy.digest, detail: `${policy.plans.length} plans, including the current one, checked against ${policy.policies.map((item) => `${item.id} ${item.version}`).join(' and ')}` }] : []),
    { title: 'Mathematical receipt SHA-256', value: currentReceipt?.mathematicalResultHash, detail: currentReceipt ? `Receipt schema ${currentReceipt.schemaVersion}` : 'No receipt has been created from this analysis.' },
  ];
}

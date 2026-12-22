/**
 * Builds a decision intelligence input from a mathematical receipt, for samples, tests and the offline tools.
 *
 * A receipt names the graph, the estimates, the date and the seed. It does not say which issues are optional or which are
 * done, so those come from the caller. Nothing is guessed: an issue is "optional" only when the caller says so.
 */
import type { MathReceiptV1 } from '../quant/phase3b';
import type { Constraints, EvidenceSource, IntelligenceInput, ScopeClass } from '../quant/intel-kernel';
import type { SingleIntervention } from '../quant/phase4a';

export interface FromReceiptOptions {
  candidates: SingleIntervention[]; optionalKeys?: string[]; doneKeys?: string[]; target: number | null;
  resources?: Partial<Constraints['resources']>; requireMeasuredEstimates?: boolean; objective?: IntelligenceInput['objective']; maxSetSize?: 1 | 2 | 3; live?: boolean;
}

export function intelligenceInputFromReceipt(receipt: Pick<MathReceiptV1, 'normalizedInput'>, options: FromReceiptOptions): IntelligenceInput {
  const n = receipt.normalizedInput; const optional = new Set(options.optionalKeys ?? []);
  const scope = Object.fromEntries(n.issueKeys.map((key) => [key, optional.has(key) ? 'optional' : 'mandatory'])) as Record<string, ScopeClass>;
  const evidenceSources = Object.fromEntries(n.issueKeys.map((key) => [key, (n.durationsByIssue[key]?.source ?? 'missing') as EvidenceSource]));
  return {
    graph: { capturedAt: n.capturedAt, issueKeys: [...n.issueKeys].sort(), doneKeys: [...(options.doneKeys ?? [])].sort(), dependencies: n.dependencies, durationsByIssue: n.durationsByIssue, deadline: n.deadline },
    seed: n.seed, scope, candidates: options.candidates, maxSetSize: options.maxSetSize ?? 3, objective: options.objective ?? 'least-change',
    constraints: {
      policy: { schemaVersion: '1.0.0', minDeadlineProbability: options.target, protectMandatoryScope: true, maxOvertimeDays: 0, maxCostExposure: null, requiredApproval: 'human', requireCompleteEvidence: true, requireVerifiedReceipt: false },
      resources: { reductionDaysBudget: null, maxChanges: null, maxDeadlineMoveDays: null, ...options.resources }, evidence: { requireMeasuredEstimates: options.requireMeasuredEstimates ?? false }, confirmedOverlaps: [],
    },
    evidenceSources, criticalKeys: [], retrievalState: 'complete', live: options.live ?? false, utility: null,
  };
}

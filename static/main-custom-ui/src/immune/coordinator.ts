import { revalidate } from '../../../../src/quant/revalidation';
import type { MathReceiptV1, MathReceiptVerification } from '../../../../src/quant/phase3b';
import type { DecisionAnalysisResponseV1 } from '../types';
import type { ExecutiveDecision } from '../lib/executiveDecision';

export type ImmuneState = 'insufficient-evidence' | 'healthy' | 'risk-detected' | 'analysis-required' | 'recovery-recommended' | 'human-approval-required' | 'evidence-invalidated' | 'revalidation-required' | 'no-safe-recommendation' | 'error-or-timeout';
export interface Assessment { state: ImmuneState; reason: string; recommendation: string | null; executionAuthorized: false; checkedAt: string | null }
export const assessment = (state: ImmuneState, reason: string, recommendation: string | null = null, checkedAt: string | null = null): Assessment => ({ state, reason, recommendation, checkedAt, executionAuthorized: false });
export function receiptOf(data: DecisionAnalysisResponseV1 | null): MathReceiptV1 | null {
  return data?.phase3b?.mode === 'receipt' && data.phase3b.state === 'complete' && data.phase3b.result ? data.phase3b.result as MathReceiptV1 : null;
}
/** Existing engine and policy outputs are consumed unchanged. No new forecast or execution decision is made here. */
export function classify(data: DecisionAnalysisResponseV1 | null, decision: ExecutiveDecision | null, verified = false): Assessment {
  if (!data) return assessment('analysis-required', 'Run a bounded check of the selected evidence.');
  if (data.state !== 'complete' || data.retrieval.state !== 'complete') return assessment('insufficient-evidence', 'The authorized evidence does not support a complete forecast.');
  if (data.monteCarlo?.state !== 'computed' || data.monteCarlo.runCount !== 1000 || data.cpm?.state !== 'computed' || data.cpm.inputHash !== data.inputHash || data.monteCarlo.inputHash !== data.inputHash || data.graph.cycleComponents.length || data.graph.missingNodes.length) return assessment('insufficient-evidence', 'The returned analysis does not contain a consistent complete schedule.');
  if (!decision || decision.verdict === 'INSUFFICIENT EVIDENCE') return assessment('insufficient-evidence', decision?.reasons[0] ?? 'The forecast and policy cannot be evaluated.');
  if (!verified) return assessment(decision.verdict === 'GO' ? 'revalidation-required' : 'risk-detected', 'Complete forecast available; freshness and mathematical verification still require a coordinated check.');
  if (decision.plan) {
    if (!decision.plan.meetsPolicy || decision.plan.needsConfirmation.length || decision.view?.plan?.id !== decision.plan.id || !['ALLOW_PROPOSAL', 'REQUIRE_APPROVAL', 'REQUIRE_DUAL_APPROVAL'].includes(decision.plan.policy.outcome)) return assessment('no-safe-recommendation', 'The modeled proposal has unmet policy or feasibility requirements.');
    return assessment('human-approval-required', decision.approval, decision.plan.label, data.capturedAt);
  }
  if (decision.verdict === 'GO') return assessment('healthy', 'The checked forecast meets the current forecast policy. Execution authority is assessed separately.', null, data.capturedAt);
  return assessment(decision.view ? 'no-safe-recommendation' : 'risk-detected', decision.reasons[0] ?? 'Review the current forecast.');
}
export interface Services {
  forecast: () => Promise<DecisionAnalysisResponseV1 | null>;
  recover: () => Promise<DecisionAnalysisResponseV1 | null>;
  recoveryProblem?: () => string | null;
  verify: (receipt: MathReceiptV1) => Promise<MathReceiptVerification | null>;
  fresh: (receipt: MathReceiptV1) => Promise<DecisionAnalysisResponseV1 | null>;
  decide: (data: DecisionAnalysisResponseV1, verified?: boolean) => ExecutiveDecision | null;
}
/** At most four existing read-only calls. No retries, persistent state, jobs, write adapters or caller identities. */
export async function coordinate(services: Services, valid: () => boolean, publish: (value: Assessment) => void): Promise<{ assessment: Assessment; data: DecisionAnalysisResponseV1 } | null> {
  if (!valid()) return null;
  publish(assessment('analysis-required', 'Reading and analyzing current authorized evidence.'));
  let data = await services.forecast();
  if (!valid()) return null;
  let view = data && services.decide(data, false);
  const initial = classify(data, view);
  if (!data || initial.state === 'insufficient-evidence' || data.state !== 'complete' || !view || view.verdict === 'INSUFFICIENT EVIDENCE') { publish(initial); return null; }
  if (view.verdict !== 'GO') {
    publish(assessment('risk-detected', 'Evaluating the existing recovery model using your current explicit settings.'));
    data = await services.recover();
    if (!valid()) return null;
    if (!data) {
      const validationProblem = services.recoveryProblem?.() ?? null;
      publish(assessment('insufficient-evidence', validationProblem ? `Recovery settings were rejected: ${validationProblem}` : 'Recovery read did not complete.'));
      return null;
    }
    view = services.decide(data, false);
  }
  const saved = receiptOf(data);
  if (!saved) { publish(assessment('insufficient-evidence', 'No complete mathematical receipt is available.')); return null; }
  publish(assessment('revalidation-required', 'Verifying the receipt, then comparing it with a fresh authorized snapshot.'));
  const verification = await services.verify(saved);
  if (!valid()) return null;
  if (verification?.status !== 'verified') { publish(assessment('evidence-invalidated', 'Mathematical verification failed or was unavailable. Recommendations are withdrawn.')); return null; }
  const today = await services.fresh(saved);
  if (!valid()) return null;
  const fresh = receiptOf(today);
  const checked = revalidate({ saved, verification, fresh, checkedAt: today?.capturedAt ?? data.capturedAt });
  if (!checked.recommendationUsable) { publish(assessment(checked.verdict === 'stale' ? 'evidence-invalidated' : 'insufficient-evidence', checked.reasons.join(' '))); return null; }
  const verifiedView = services.decide(data, true);
  const result = classify(data, verifiedView, true);
  if (result.recommendation) publish(assessment('recovery-recommended', 'The verified model supports a proposal for human review.', result.recommendation));
  publish(result);
  return { assessment: result, data };
}

/**
 * One forecast verdict for a decision maker.
 *
 * The rules are plain comparisons against limits that a person chose. Nothing is
 * weighted or estimated here, and the verdict always describes the CURRENT plan.
 * A recovery plan can turn NO-GO into AT RISK, but never into GO: it has not been
 * approved or carried out.
 */
import { percentText } from './interpretation.js';

export const VERDICT_VERSION = 'king-verdict.1.0.0';
export type Verdict = 'GO' | 'AT RISK' | 'NO-GO' | 'INSUFFICIENT EVIDENCE';
export interface VerdictPolicy {
  /** Chance of meeting the deadline that a GO needs, from 0 to 1. */
  goProbability: number | null;
  /** Below this chance the current plan is a NO-GO, unless a supported plan reaches the GO level. */
  floorProbability: number;
  maxEvidenceAgeHours: number; requireVerifiedReceipt: boolean;
}
export const DEFAULT_VERDICT_POLICY: Omit<VerdictPolicy, 'goProbability'> = { floorProbability: 0.5, maxEvidenceAgeHours: 24, requireVerifiedReceipt: false };
export interface VerdictInput {
  analysisState: string; deadline: string | null; probability: number | null; runCount: number;
  /** Hours since the evidence was read. Null when age has no meaning (synthetic data). */
  ageHours: number | null;
  receipt: 'verified' | 'rejected' | 'unchecked';
  /** Only a plan that passed the limits and has no unconfirmed overlap. */
  plan: { label: string; originalProbability: number | null; moved: boolean } | null;
  /** False until recovery changes have been simulated. */
  searched: boolean;
}
export interface VerdictResult { algorithmVersion: string; verdict: Verdict; reasons: string[]; cautions: string[] }

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

/** Null when the policy is usable, otherwise one sentence for the user. */
export function policyProblem(policy: VerdictPolicy): string | null {
  const share = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;
  if (policy.goProbability !== null && !share(policy.goProbability)) return 'The required chance must be from 0 to 100 percent.';
  if (!share(policy.floorProbability)) return 'The NO-GO level must be from 0 to 100 percent.';
  if (policy.goProbability !== null && policy.floorProbability > policy.goProbability) return 'The NO-GO level cannot be above the required chance.';
  if (!Number.isFinite(policy.maxEvidenceAgeHours) || policy.maxEvidenceAgeHours <= 0 || policy.maxEvidenceAgeHours > 8760) return 'The evidence age must be more than 0 and at most 8760 hours.';
  return null;
}

export function decide(input: VerdictInput, policy: VerdictPolicy): VerdictResult {
  const result = (verdict: Verdict, reasons: string[], cautions: string[] = []): VerdictResult => ({ algorithmVersion: VERDICT_VERSION, verdict, reasons, cautions });
  const missing: string[] = [];
  const problem = policyProblem(policy); if (problem) missing.push(problem);
  if (input.analysisState !== 'complete') missing.push(`The analysis is not complete. Its state is “${input.analysisState.replaceAll('-', ' ')}”.`);
  else if (input.deadline === null) missing.push('No deadline is set, so there is nothing to meet.');
  else if (input.probability === null) missing.push('The chance of meeting the deadline could not be calculated.');
  if (policy.goProbability === null) missing.push('No required chance is set.');
  if (input.ageHours !== null && !(input.ageHours <= policy.maxEvidenceAgeHours)) missing.push(`The evidence is ${Math.floor(input.ageHours)} hours old. Your limit is ${policy.maxEvidenceAgeHours}.`);
  if (input.receipt === 'rejected') missing.push('The receipt of this forecast failed its check.');
  if (policy.requireVerifiedReceipt && input.receipt === 'unchecked') missing.push('Your policy needs a verified receipt, and this one has not been checked.');
  if (missing.length) return result('INSUFFICIENT EVIDENCE', missing);

  const probability = input.probability!; const target = policy.goProbability!; const { plan } = input;
  // Two standard errors of a simulated share. Inside it, another seed could differ.
  const margin = 2 * Math.sqrt(probability * (1 - probability) / Math.max(1, input.runCount));
  const cautions = Math.abs(probability - target) <= margin || Math.abs(probability - policy.floorProbability) <= margin
    ? [`This is a close call. The simulated chance can differ by about ${(margin * 100).toFixed(1)} points from run to run.`] : [];
  const chance = `The current plan has a ${percent(probability)} chance of meeting the deadline`;
  if (probability >= target) return result('GO', [`${chance}. The policy asks for ${percentText(target)}.`], cautions);
  const short = `${chance}. That is ${((target - probability) * 100).toFixed(1)} points below the required ${percentText(target)}.`;
  const keepsDate = plan !== null && plan.originalProbability !== null && plan.originalProbability >= target;
  if (keepsDate) return result('AT RISK', [short, `“${plan.label}” would reach ${percent(plan.originalProbability!)} on the original date. It still needs approval, and the team must carry it out.`], cautions);
  const recovery = plan?.moved ? 'The only supported plan needs a later date, so it does not rescue the original one.'
    : input.searched ? 'No tested change reaches the required chance on the original date.' : 'No recovery option has been tested yet.';
  if (probability < policy.floorProbability) return result('NO-GO', [short, `It is also below the NO-GO level of ${percentText(policy.floorProbability)}.`, recovery], cautions);
  return result('AT RISK', [short, recovery], cautions);
}

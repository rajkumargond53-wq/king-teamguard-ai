import { useEffect, useMemo, useState } from 'react';
import { percentFromShare, shareFromPercent } from '../../../../src/quant/interpretation';
import { DEFAULT_VERDICT_POLICY, policyProblem, type VerdictPolicy } from '../../../../src/quant/verdict';

const defaults = { floor: String(percentFromShare(DEFAULT_VERDICT_POLICY.floorProbability)), age: String(DEFAULT_VERDICT_POLICY.maxEvidenceAgeHours), receipt: DEFAULT_VERDICT_POLICY.requireVerifiedReceipt };
const value = (text: string) => text.trim() ? Number(text) : NaN;

/** Limits for the verdict. The required chance is shared with Release Rescue, so both always agree. */
export function useVerdictPolicy(goProbability: number | null, context: string) {
  const [inputs, setInputs] = useState(defaults);
  // Like every other input, limits set for one context are not carried to the next.
  useEffect(() => setInputs(defaults), [context]);
  const policy = useMemo<VerdictPolicy>(() => ({ goProbability, floorProbability: shareFromPercent(value(inputs.floor)), maxEvidenceAgeHours: value(inputs.age), requireVerifiedReceipt: inputs.receipt }), [goProbability, inputs]);
  return { inputs, policy, problem: policyProblem(policy), update: (change: Partial<typeof defaults>) => setInputs((current) => ({ ...current, ...change })) };
}
export type VerdictPolicyController = ReturnType<typeof useVerdictPolicy>;

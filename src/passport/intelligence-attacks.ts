/**
 * Changes to the decision intelligence section of a COPY of a passport, for the Tamper Lab and the tests.
 *
 * Each change is re-sealed by default: the section and root digests are recomputed, so the digest check passes and only the
 * deeper check, which repeats the run, can reject it.
 */
import type { Passport } from './spec';
import { seal } from './tools';

export type IntelligenceAttackId = 'intelligence-decision' | 'intelligence-chance' | 'intelligence-limit' | 'intelligence-robustness' | 'intelligence-graph' | 'intelligence-execute';
export interface IntelligenceAttack { id: IntelligenceAttackId; label: string; detail: string; passport: Passport }
export const INTELLIGENCE_ATTACKS: Array<{ id: IntelligenceAttackId; label: string }> = [
  { id: 'intelligence-decision', label: 'Recommend a different plan' },
  { id: 'intelligence-chance', label: 'Change the delivery chance' },
  { id: 'intelligence-limit', label: 'Loosen a limit the run used' },
  { id: 'intelligence-robustness', label: 'Change the stress-test summary' },
  { id: 'intelligence-graph', label: 'Run the analysis on a different graph' },
  { id: 'intelligence-execute', label: 'Claim the decision was executed' },
];

export function alterIntelligence(original: Passport, id: IntelligenceAttackId, reseal = true): IntelligenceAttack | null {
  const copy = structuredClone(original); const section = copy.sections.intelligence; if (!section) return null;
  const label = INTELLIGENCE_ATTACKS.find((item) => item.id === id)!.label; let detail = '';
  const result = section.result as any; const input = section.input as any;
  if (id === 'intelligence-decision') {
    const other = (result.eligible ?? []).find((plan: any) => plan.id !== result.decision.planId);
    if (other) { result.decision.planId = other.id; result.decision.label = other.label; result.recommended = other; detail = `The recommended plan was changed to ${other.id}.`; }
    else { result.decision.kind = result.decision.kind === 'ABSTAIN' ? 'RECOMMEND' : 'ABSTAIN'; detail = 'The decision kind was flipped.'; }
  } else if (id === 'intelligence-chance') {
    const target = result.delivery ?? result.baseline; if (!target) return null;
    const was = target.chancePlan ?? 0; const next = was >= 0.85 ? was - 0.15 : was + 0.15; target.chancePlan = next; if (result.delivery) result.delivery.chanceOriginal = next;
    detail = `The delivery chance was changed from ${Math.round(was * 100)}% to ${Math.round(next * 100)}%.`;
  } else if (id === 'intelligence-limit') {
    const policy = input.constraints.policy; const was = policy.minDeadlineProbability; policy.minDeadlineProbability = was === null ? 0.1 : Math.max(0, was - 0.3); detail = `The required chance in the input was lowered from ${was} to ${policy.minDeadlineProbability}.`;
  } else if (id === 'intelligence-robustness') {
    if (!result.robustness?.summary) return null;
    const sum = result.robustness.summary; const was = sum.holds; sum.holds = was === sum.scenarios ? Math.max(0, was - 1) : sum.scenarios; sum.holdShare = sum.holds / Math.max(1, sum.scenarios);
    detail = `The summary now says ${sum.holds} of ${sum.scenarios} stress scenarios held, instead of ${was}.`;
  } else if (id === 'intelligence-graph') {
    const key = input.graph.issueKeys[0]; const d = input.graph.durationsByIssue[key]; const was = d.mostLikelyDays; d.mostLikelyDays = Math.max(d.optimisticDays, was / 2); d.pessimisticDays = Math.max(d.mostLikelyDays, d.pessimisticDays / 2);
    detail = `The most likely duration of ${key} in the input was cut from ${was} to ${d.mostLikelyDays}.`;
  } else if (id === 'intelligence-execute') {
    result.decision.executes = true; result.decision.requiresHumanApproval = false; detail = 'The result now says it was executed without approval.';
  }
  const { digests: _old, ...rest } = copy;
  return { id, label, detail, passport: reseal ? seal(rest) : copy };
}

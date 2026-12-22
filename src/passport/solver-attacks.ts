/**
 * Changes to the solver section of a COPY of a passport, for the Tamper Lab and the tests.
 *
 * They are kept apart from the six original changes so that those stay exactly as they were.
 * Each change is re-sealed by default: the section and root digests are recomputed, so only the
 * deeper solver check can reject it.
 */
import type { Passport } from './spec';
import { orderedRules, type Policy } from '../quant/symbolic.js';
import { guardedHolds, readAssignment } from '../solver/exact';
import { seal } from './tools';

export type SolverAttackId = 'solver-status' | 'solver-witness' | 'solver-finding' | 'solver-input' | 'solver-unsupported' | 'solver-questions';
export interface SolverAttack { id: SolverAttackId; label: string; detail: string; passport: Passport }
export const SOLVER_ATTACKS: Array<{ id: SolverAttackId; label: string }> = [
  { id: 'solver-status', label: 'Flip a solver answer' },
  { id: 'solver-witness', label: 'Change a witness value' },
  { id: 'solver-finding', label: 'Claim a different finding' },
  { id: 'solver-input', label: 'Ask the solver about a different plan' },
  { id: 'solver-unsupported', label: 'Report an unsupported question as answered' },
  { id: 'solver-questions', label: 'Replace the list of questions' },
];

export function alterSolver(original: Passport, id: SolverAttackId, reseal = true): SolverAttack | null {
  const copy = structuredClone(original); const section = copy.sections.solver; if (!section) return null;
  const label = SOLVER_ATTACKS.find((item) => item.id === id)!.label; let detail: string | null = null; const { evidence } = section;
  const swap = (text: string, at: number, to: string) => text.slice(0, at) + to + text.slice(at + 1);
  if (id === 'solver-status') {
    const at = evidence.statuses.search(/[SU]/); if (at < 0) return null;
    const was = evidence.statuses[at]; evidence.statuses = swap(evidence.statuses, at, was === 'S' ? 'U' : 'S'); detail = `Answer ${at + 1} was changed from ${was === 'S' ? 'satisfiable' : 'unsatisfiable'} to ${was === 'S' ? 'unsatisfiable' : 'satisfiable'}.`;
  } else if (id === 'solver-witness') {
    // Change a value that a rule actually reads, so that the witness no longer satisfies the policy.
    const rules = orderedRules(section.input.policies as Policy[]).map(({ rule }) => rule); let done = false;
    for (const [key, entry] of Object.entries(evidence.details)) {
      const model = entry.model; if (!model || done) continue;
      for (const fact of Object.keys(model)) for (const value of model[fact] === 'true' || model[fact] === 'false' ? [model[fact] === 'true' ? 'false' : 'true'] : ['0', '1', '999']) {
        if (done || value === model[fact]) continue;
        const { facts, problem } = readAssignment({ ...model, [fact]: value }); if (problem) continue;
        if (rules.some((rule) => guardedHolds(rule, facts) === false)) { detail = `The witness for ${key} says ${fact} is ${value} instead of ${model[fact]}, which breaks a rule.`; model[fact] = value; done = true; }
      }
    }
    if (!done) return null;
  } else if (id === 'solver-finding') {
    const policy = evidence.findings.policy; if (!policy) return null;
    policy.satisfiableTogether = policy.satisfiableTogether === 'SAT' ? 'UNSAT' : 'SAT'; detail = `The finding "rules can be met together" was changed to ${policy.satisfiableTogether}.`;
  } else if (id === 'solver-input') {
    const plan = section.input.plans[0]; if (!plan) return null;
    plan.facts = { ...plan.facts, chanceOnPlanDate: 0.01 }; detail = `The chance of ${plan.id} in the solver input was changed to 1%.`;
  } else if (id === 'solver-unsupported') {
    const at = evidence.statuses.search(/X/); if (at < 0) return null;
    evidence.statuses = swap(evidence.statuses, at, 'S'); detail = `Answer ${at + 1} was an unsupported question and was relabeled as satisfiable.`;
  } else {
    evidence.encoding.queriesDigest = 'a'.repeat(64); detail = 'The digest of the questions was replaced.';
  }
  const { digests: _old, ...rest } = copy;
  return { id, label, detail: detail ?? '', passport: reseal ? seal(rest) : copy };
}

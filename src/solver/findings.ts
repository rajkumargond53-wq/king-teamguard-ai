/**
 * What the answers add up to. The runner and the checker both call deriveFindings, so the
 * conclusions in an evidence file are reproducible from its per-query answers alone.
 */
import { orderedRules, type Policy } from '../quant/symbolic.js';
import type { Findings, QueryResult, SmtQuery, SolverInput, Status } from './spec';

export type Answers = { status: (id: string) => Status | undefined; detail: (id: string) => Pick<QueryResult, 'model' | 'core' | 'objective' | 'reason'> | undefined };

/** Only these answers keep their model. The others are reduced to a status, which keeps evidence small. */
export const keepsModel = (query: SmtQuery): boolean =>
  query.id === 'policy.together' || query.id === 'policy.eligibility' || /^(rule|pair)\./.test(query.id) || /^plan\.\d+\.(possible|necessary|fixA|fixB)$/.test(query.id) || /^schedule\.(deadline|makespan)\./.test(query.id) || /^life\.\d+\.window$/.test(query.id);
export const keepsCore = (query: SmtQuery): boolean => query.kind === 'core';

export function deriveFindings(input: SolverInput, answers: Answers): Findings {
  const get = (id: string): Status => answers.status(id) ?? 'UNSUPPORTED';
  let policy: Findings['policy'] = null;
  if (input.policyProblems === 0 && input.policies.length) {
    const rules = orderedRules(input.policies as Policy[]).map(({ rule }) => rule); const ids = rules.map((rule) => rule.id);
    const impossible: string[] = []; const neverApplies: string[] = []; const pairs: string[][] = [];
    const sound = rules.map((rule, index) => get(`rule.${index}.met`) === 'SAT');
    rules.forEach((rule, index) => {
      const reachable = rule.when ? get(`rule.${index}.applies`) : 'SAT';
      if (rule.when && reachable === 'UNSAT') neverApplies.push(ids[index]);
      if (reachable === 'SAT' && get(`rule.${index}.met`) === 'UNSAT') impossible.push(ids[index]);
    });
    rules.forEach((_, i) => rules.slice(i + 1).forEach((__, offset) => {
      const j = i + 1 + offset; if (answers.status(`pair.${i}.${j}.both`) === undefined || !sound[i] || !sound[j]) return;
      if (get(`pair.${i}.${j}.both`) === 'UNSAT' && get(`pair.${i}.${j}.first`) === 'SAT' && get(`pair.${i}.${j}.second`) === 'SAT') pairs.push([ids[i], ids[j]]);
    }));
    const core = answers.detail('policy.together')?.core;
    policy = {
      satisfiableTogether: get('policy.together'), eligibilityFeasible: get('policy.eligibility'),
      impossible: impossible.sort(), neverApplies: neverApplies.sort(), pairs: pairs.map((pair) => [...pair].sort()).sort((a, b) => a.join() < b.join() ? -1 : 1),
      cores: get('policy.together') === 'UNSAT' && core ? [core.map((position) => ids[position]).sort()] : [],
      pairsComplete: answers.status('pair.limit') === undefined,
    };
  }
  const plans = input.plans.slice(0, 50).map((plan, k) => ({
    id: plan.id, possible: get(`plan.${k}.possible`), necessary: get(`plan.${k}.necessary`),
    fixDecisions: answers.status(`plan.${k}.fixA`) ?? 'NOT_ASKED' as const, fixForecast: answers.status(`plan.${k}.fixB`) ?? 'NOT_ASKED' as const,
  }));
  const variants = ['optimistic', 'mostLikely', 'pessimistic'] as const;
  const schedule: Findings['schedule'] = input.schedule ? {
    acyclic: get('schedule.acyclic'),
    makespan: Object.fromEntries(variants.map((variant) => [variant, get(`schedule.makespan.${variant}`) === 'SAT' ? answers.detail(`schedule.makespan.${variant}`)?.model?.makespan ?? null : null])) as Record<typeof variants[number], string | null>,
    deadline: input.schedule.remainingDays === null ? null : Object.fromEntries(variants.map((variant) => [variant, get(`schedule.deadline.${variant}`)])) as Record<typeof variants[number], Status>,
  } : null;
  const lifecycle = input.lifecycle.slice(0, 50).map((decision, k) => ({ decisionId: decision.decisionId, consistent: get(`life.${k}.consistent`), window: get(`life.${k}.window`) }));
  return { policy, plans, schedule, lifecycle };
}

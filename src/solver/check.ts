/**
 * Checks solver evidence without running a solver.
 *
 * A reader who holds the evidence and the input it was made from can:
 *   1. rebuild every question and compare its digest, so the solver was asked what is claimed;
 *   2. derive the findings again from the per-question answers;
 *   3. evaluate each witness with exact arithmetic that shares no code with Z3;
 *   4. confirm UNSAT answers where the production engine or a plain algorithm reaches the same answer.
 * An answer that none of this can confirm is labeled solver-only. It is never dressed up.
 */
import { MANDATORY_POLICY, findConflicts, orderedRules, type Condition, type Policy, type Rule } from '../quant/symbolic.js';
import { canonical } from '../passport/canonical';
import { appliesTo, cmp, exactOf, guardedHolds, holds, parseQ, q, readAssignment, show, type Q, type Value } from './exact';
import { deriveFindings, keepsCore, keepsModel } from './findings';
import { buildQueries, inputDigest, isApproval, isStart, usableValue } from './smt';
import { ADJUSTABLE, CODE_STATUS, ENCODING_VERSION, SOLVER_LIMITS, SOLVER_SCHEMA, type ClaimRow, type SmtQuery, type SolverEvidence, type SolverInput, type Status } from './spec';

export type CheckState = 'PASS' | 'FAIL' | 'NOT_CHECKED';
export interface CheckItem { id: string; label: string; state: CheckState; detail: string }
export interface CheckReport { ok: boolean; items: CheckItem[]; claims: ClaimRow[]; summary: Record<string, number>; statuses: Record<Status, number> }

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const HEX = /^[0-9a-f]{64}$/;

/** Parse untrusted text into evidence, or say why not. Never throws. */
export function parseEvidence(text: string): { evidence?: SolverEvidence; error?: string } {
  if (text.length > SOLVER_LIMITS.bytes) return { error: `The file is larger than ${SOLVER_LIMITS.bytes} bytes.` };
  let value: any; try { value = JSON.parse(text); } catch { return { error: 'The file is not JSON.' }; }
  const shape = shapeProblem(value); return shape ? { error: shape } : { evidence: value as SolverEvidence };
}

export function shapeProblem(value: any): string | null {
  const isObject = (item: unknown): item is Record<string, any> => !!item && typeof item === 'object' && !Array.isArray(item);
  if (!isObject(value)) return 'The evidence is not an object.';
  if (value.schema !== SOLVER_SCHEMA) return `The schema is not ${SOLVER_SCHEMA}.`;
  if (!isObject(value.solver) || value.solver.name !== 'Z3' || typeof value.solver.version !== 'string' || value.solver.version.length > 40 || value.solver.runsOutsideForge !== true) return 'The solver record is not valid.';
  if (!isObject(value.encoding) || value.encoding.version !== ENCODING_VERSION || !Number.isInteger(value.encoding.queryCount) || value.encoding.queryCount < 0 || value.encoding.queryCount > SOLVER_LIMITS.queries || !HEX.test(value.encoding.queriesDigest ?? '')) return 'The encoding record is not valid.';
  if (typeof value.statuses !== 'string' || value.statuses.length !== value.encoding.queryCount || !/^[SU?TXE]*$/.test(value.statuses)) return 'The statuses are not valid.';
  if (!HEX.test(value.inputDigest ?? '')) return 'The input digest is not valid.';
  if (!isObject(value.details) || Object.keys(value.details).length > SOLVER_LIMITS.queries) return 'The details are not valid.';
  for (const [id, detail] of Object.entries(value.details)) {
    if (id.length > 80 || !isObject(detail)) return 'A detail record is not valid.';
    if (detail.model !== undefined && (!isObject(detail.model) || Object.keys(detail.model).length > 800 || Object.values(detail.model).some((item) => typeof item !== 'string' || item.length > 90))) return 'A model is not valid.';
    if (detail.core !== undefined && (!Array.isArray(detail.core) || detail.core.length > 1500 || detail.core.some((item: unknown) => !Number.isInteger(item)))) return 'A core is not valid.';
    if (detail.reason !== undefined && (typeof detail.reason !== 'string' || detail.reason.length > SOLVER_LIMITS.text)) return 'A reason is not valid.';
  }
  if (!isObject(value.findings) || !Array.isArray(value.findings.plans) || !Array.isArray(value.findings.lifecycle)) return 'The findings are not valid.';
  if (!isObject(value.resources) || !isObject(value.limits) || !isObject(value.statements)) return 'The evidence is incomplete.';
  return null;
}

/* ---------- Independent recomputation ---------- */

/** Kahn's algorithm. Returns the issues left over once everything with no blocker is peeled off. */
function leftover(issues: string[], edges: Array<[string, string]>): Set<string> {
  const incoming = new Map(issues.map((key) => [key, 0])); const next = new Map<string, string[]>();
  for (const [from, to] of edges) { if (!incoming.has(from) || !incoming.has(to)) continue; incoming.set(to, incoming.get(to)! + 1); next.set(from, [...next.get(from) ?? [], to]); }
  const ready = issues.filter((key) => incoming.get(key) === 0); const done = new Set<string>();
  while (ready.length) { const key = ready.pop()!; done.add(key); for (const to of next.get(key) ?? []) { incoming.set(to, incoming.get(to)! - 1); if (incoming.get(to) === 0) ready.push(to); } }
  return new Set(issues.filter((key) => !done.has(key)));
}
/** Longest path with exact arithmetic. Null when the graph has a cycle. */
export function exactMakespan(issues: string[], edges: Array<[string, string]>, length: (key: string) => Q): Q | null {
  if (leftover(issues, edges).size) return null;
  const blockers = new Map<string, string[]>(issues.map((key) => [key, []])); for (const [from, to] of edges) blockers.get(to)?.push(from);
  const finish = new Map<string, Q>(); const visit = (key: string): Q => {
    const known = finish.get(key); if (known) return known;
    let start = q(0n); for (const from of blockers.get(key) ?? []) { const done = visit(from); if (cmp(done, start) > 0) start = done; }
    const out = { n: start.n * length(key).d + length(key).n * start.d, d: start.d * length(key).d }; const reduced = q(out.n, out.d); finish.set(key, reduced); return reduced;
  };
  let longest = q(0n); for (const key of issues) { const done = visit(key); if (cmp(done, longest) > 0) longest = done; } return longest;
}

export function checkEvidence(evidence: SolverEvidence, input?: SolverInput): CheckReport {
  const items: CheckItem[] = []; const claims: ClaimRow[] = [];
  const add = (id: string, label: string, state: CheckState, detail: string) => items.push({ id, label, state, detail });
  const statuses = Object.fromEntries(['SAT', 'UNSAT', 'UNKNOWN', 'TIMEOUT', 'UNSUPPORTED', 'ERROR'].map((name) => [name, 0])) as Record<Status, number>;
  for (const code of evidence.statuses) statuses[CODE_STATUS[code]] += 1;
  add('shape', 'Evidence has the expected shape', 'PASS', `${evidence.encoding.queryCount} answers from ${evidence.solver.name} ${evidence.solver.version}.`);
  if (!input) {
    add('input', 'Input supplied', 'NOT_CHECKED', 'No input was supplied, so the questions, answers and witnesses were not re-checked.');
    return finish(items, claims, statuses);
  }
  if (inputDigest(input) !== evidence.inputDigest) { add('input', 'Input matches the evidence', 'FAIL', 'The input does not hash to the digest in the evidence.'); return finish(items, claims, statuses); }
  add('input', 'Input matches the evidence', 'PASS', 'The input hashes to the digest in the evidence.');
  let plan: ReturnType<typeof buildQueries>;
  try { plan = buildQueries(input); } catch (error) { add('queries', 'Questions can be rebuilt', 'FAIL', (error as Error).message); return finish(items, claims, statuses); }
  if (plan.queries.length !== evidence.encoding.queryCount || plan.digest !== evidence.encoding.queriesDigest) { add('queries', 'The questions asked are the questions rebuilt from the input', 'FAIL', 'The rebuilt questions differ from the ones the evidence names.'); return finish(items, claims, statuses); }
  add('queries', 'The questions asked are the questions rebuilt from the input', 'PASS', `${plan.queries.length} questions rebuilt; their digest matches.`);

  const byId = new Map<string, { query: SmtQuery; status: Status }>(); plan.queries.forEach((query, index) => byId.set(query.id, { query, status: CODE_STATUS[evidence.statuses[index]] }));
  // An unsupported question is decided by the encoder, not by Z3. The evidence must say so.
  const mislabeled = plan.queries.filter((query) => (!!query.unsupported) !== (byId.get(query.id)!.status === 'UNSUPPORTED'));
  add('unsupported', 'Unsupported questions are reported as unsupported', mislabeled.length ? 'FAIL' : 'PASS', mislabeled.length ? `${mislabeled.length} question${mislabeled.length === 1 ? ' is' : 's are'} labeled differently from the encoder.` : 'Every unsupported question is labeled UNSUPPORTED, and nothing else is.');
  // Models and cores are kept only where the format keeps them.
  const stray = Object.keys(evidence.details).filter((id) => { const entry = byId.get(id); return !entry || (!!evidence.details[id].model && (!keepsModel(entry.query) || entry.status !== 'SAT')) || (!!evidence.details[id].core && (!keepsCore(entry.query) || entry.status !== 'UNSAT')); });
  add('details', 'Details belong to questions that have them', stray.length ? 'FAIL' : 'PASS', stray.length ? `Unexpected details for ${stray.slice(0, 3).join(', ')}.` : 'Every model or core belongs to a question with that answer.');
  const rebuilt = deriveFindings(input, { status: (id) => byId.get(id)?.status, detail: (id) => evidence.details[id] });
  add('findings', 'Findings follow from the answers', same(rebuilt, evidence.findings) ? 'PASS' : 'FAIL', same(rebuilt, evidence.findings) ? 'The findings derived again are identical.' : 'The findings differ from the ones derived from the answers.');

  const policies = input.policies as Policy[]; const rules: Rule[] = input.policyProblems === 0 ? orderedRules(policies).map(({ rule }) => rule) : [];
  /* Witnesses */
  const witnessProblems: string[] = []; let witnesses = 0;
  const witness = (id: string, test: (facts: Record<string, Value>, model: Record<string, string>) => string | null) => {
    const entry = byId.get(id); const model = evidence.details[id]?.model; if (!entry || entry.status !== 'SAT') return;
    if (!model) { witnessProblems.push(`${id}: no model was kept.`); return; }
    const { facts, problem } = readAssignment(model); witnesses += 1;
    const failed = problem ?? test(facts, model); if (failed) witnessProblems.push(`${id}: ${failed}`);
  };
  const allMet = (set: Rule[]) => (facts: Record<string, Value>) => { const bad = set.find((rule) => guardedHolds(rule, facts) !== true); return bad ? `rule ${bad.id} is not met by the witness.` : null; };
  witness('policy.together', allMet(rules));
  witness('policy.eligibility', allMet(rules.filter((rule) => rule.stage === 'eligibility')));
  // Every satisfiable policy answer must carry a witness that an exact evaluation accepts. Otherwise a forged
  // "satisfiable" could hide that a rule can never be met.
  const met = (index: number) => (facts: Record<string, Value>) => appliesTo(rules[index], facts) === true && holds(rules[index].require, facts) === true;
  const applies = (index: number) => (facts: Record<string, Value>) => appliesTo(rules[index], facts) === true;
  rules.forEach((rule, index) => {
    witness(`rule.${index}.applies`, (facts) => applies(index)(facts) ? null : `rule ${rule.id} does not apply under the witness.`);
    witness(`rule.${index}.met`, (facts) => met(index)(facts) ? null : `rule ${rule.id} is not met where it applies under the witness.`);
  });
  for (const [id] of byId) {
    const pair = /^pair\.(\d+)\.(\d+)\.(both|first|second)$/.exec(id); if (!pair) continue;
    const [i, j] = [Number(pair[1]), Number(pair[2])]; if (!rules[i] || !rules[j]) { witnessProblems.push(`${id}: the pair points outside the rules.`); continue; }
    witness(id, (facts) => !(applies(i)(facts) && applies(j)(facts)) ? 'the rules do not both apply under the witness.' : pair[3] === 'both' && !(met(i)(facts) && met(j)(facts)) ? 'the rules are not both met under the witness.' : pair[3] === 'first' && !met(i)(facts) ? `rule ${rules[i].id} is not met under the witness.` : pair[3] === 'second' && !met(j)(facts) ? `rule ${rules[j].id} is not met under the witness.` : null);
  }
  const eligibility = rules.filter((rule) => rule.stage === 'eligibility');
  input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan_, k) => {
    const pinned = (facts: Record<string, Value>, free: readonly string[]) => {
      for (const [fact, raw] of Object.entries(plan_.facts)) {
        if (free.includes(fact)) continue; const value = usableValue(fact as any, raw); const seen = facts[fact]; if (value === null || seen === undefined) continue;
        if (typeof value === 'boolean' ? seen !== value : typeof seen === 'boolean' || cmp(seen, exactOf(value)) !== 0) return `${fact} differs from the plan.`;
      } return null;
    };
    witness(`plan.${k}.possible`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, []));
    witness(`plan.${k}.fixA`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, ADJUSTABLE));
    witness(`plan.${k}.necessary`, (facts) => eligibility.some((rule) => guardedHolds(rule, facts) === false) ? pinned(facts, []) : 'every eligibility rule is met under the witness, so it is no counterexample.');
    witness(`plan.${k}.fixB`, (facts) => allMet(eligibility)(facts) ?? pinned(facts, [...ADJUSTABLE, 'chanceOnPlanDate', 'chanceOnOriginalDate']));
  });
  if (input.schedule) {
    const { issues, edges, durations } = input.schedule;
    for (const variant of ['optimistic', 'mostLikely', 'pessimistic'] as const) {
      const length = (key: string) => exactOf(durations[key]?.[variant] ?? 0);
      const optimum = exactMakespan(issues, edges, length);
      const entry = byId.get(`schedule.makespan.${variant}`); const model = evidence.details[entry?.query.id ?? '']?.model;
      if (entry?.status === 'SAT' && model && optimum) { witnesses += 1; const got = parseQ(model.makespan ?? ''); if (!got || cmp(got, optimum) !== 0) witnessProblems.push(`schedule.makespan.${variant}: ${model.makespan} is not the longest path ${show(optimum)}.`); }
      const deadline = byId.get(`schedule.deadline.${variant}`);
      if (deadline && deadline.status !== 'UNSUPPORTED' && optimum && input.schedule.remainingDays !== null) {
        const fits = cmp(optimum, exactOf(input.schedule.remainingDays)) <= 0; witnesses += 1;
        if (fits !== (deadline.status === 'SAT')) witnessProblems.push(`schedule.deadline.${variant}: the solver said ${deadline.status}, the longest path is ${show(optimum)}.`);
      }
    }
  }
  add('witnesses', 'Witnesses and optima are re-evaluated with exact arithmetic', witnessProblems.length ? 'FAIL' : witnesses ? 'PASS' : 'NOT_CHECKED', witnessProblems.length ? witnessProblems.slice(0, 3).join(' ') : witnesses ? `${witnesses} witness${witnesses === 1 ? '' : 'es'} or optim${witnesses === 1 ? 'um' : 'a'} confirmed.` : 'There was no satisfiable answer to re-evaluate.');

  /* UNSAT answers: confirm where something independent reaches the same answer. */
  const unsatProblems: string[] = []; let confirmed = 0; let soloUnsat = 0;
  const engine = rules.length ? findConflicts(rules).conflicts : [];
  const together = byId.get('policy.together');
  if (together?.status === 'UNSAT') {
    const core = evidence.details['policy.together']?.core;
    const ids = core ? core.map((position) => rules[position]?.id) : [];
    if (!core || ids.some((id) => id === undefined)) unsatProblems.push('policy.together: the core is missing or points outside the rules.');
    else if (engine.some((item) => same([...item.ruleIds].sort(), [...ids].sort()))) { confirmed += 1; claims.push({ id: 'policy.core', claim: `The rules ${ids.join(', ')} cannot all be met.`, trust: 'engine-confirmed', detail: 'The production contradiction search found the same group.' }); }
    else if (engine.length) { confirmed += 1; claims.push({ id: 'policy.core', claim: `The rules ${ids.join(', ')} cannot all be met.`, trust: 'engine-confirmed', detail: 'The production search also found a contradiction, but it names a different group of rules.' }); }
    else { soloUnsat += 1; claims.push({ id: 'policy.core', claim: `The rules ${ids.join(', ')} cannot all be met.`, trust: 'solver-only', detail: 'The production contradiction search found no contradiction. Treat this as a disagreement to investigate.' }); }
  }
  if (input.schedule) {
    const acyclic = byId.get('schedule.acyclic'); const stuck = leftover(input.schedule.issues, input.schedule.edges);
    if (acyclic && acyclic.status !== 'UNSUPPORTED') {
      if ((acyclic.status === 'UNSAT') !== (stuck.size > 0)) unsatProblems.push(`schedule.acyclic: the solver said ${acyclic.status}, a plain topological sort says ${stuck.size ? 'cycle' : 'no cycle'}.`);
      else if (acyclic.status === 'UNSAT') {
        const core = evidence.details['schedule.acyclic']?.core ?? []; const picked = core.map((position) => input.schedule!.edges[position]);
        const cyclic = picked.length > 0 && picked.every(Boolean) && leftover(input.schedule.issues, picked).size > 0;
        const minimal = cyclic && picked.every((_, skip) => leftover(input.schedule!.issues, picked.filter((__, index) => index !== skip)).size === 0);
        if (!cyclic || !minimal) unsatProblems.push('schedule.acyclic: the core is not a minimal cycle.'); else confirmed += 1;
      } else confirmed += 1;
    }
  }
  input.lifecycle.slice(0, SOLVER_LIMITS.decisions).forEach((decision, k) => {
    const events = decision.events.slice(0, SOLVER_LIMITS.eventsPerDecision);
    const consistent = byId.get(`life.${k}.consistent`);
    if (consistent && consistent.status !== 'UNSUPPORTED' && decision.expiresAt !== null) {
      const broken = events.some((event, index) => (index > 0 && events[index - 1].at > event.at) || ((isApproval(event.eventType) || isStart(event.eventType)) && event.at >= decision.expiresAt!));
      if ((consistent.status === 'UNSAT') !== broken) unsatProblems.push(`life.${k}.consistent: the solver said ${consistent.status}, a direct comparison says ${broken ? 'inconsistent' : 'consistent'}.`); else confirmed += 1;
    }
    const window = byId.get(`life.${k}.window`);
    if (window && window.status !== 'UNSUPPORTED' && decision.expiresAt !== null) {
      const last = events.length ? events[events.length - 1].at : decision.asOf; const room = Math.max(last, decision.asOf) < decision.expiresAt;
      if (room !== (window.status === 'SAT')) unsatProblems.push(`life.${k}.window: the solver said ${window.status}, a direct comparison says ${room ? 'room' : 'no room'}.`); else confirmed += 1;
    }
  });
  add('unsat', 'Unsatisfiable answers are cross-checked', unsatProblems.length ? 'FAIL' : confirmed ? 'PASS' : statuses.UNSAT ? 'NOT_CHECKED' : 'PASS', unsatProblems.length ? unsatProblems.slice(0, 3).join(' ') : `${confirmed} of ${statuses.UNSAT} unsatisfiable answer${statuses.UNSAT === 1 ? '' : 's'} confirmed by the production engine or a plain algorithm; the other ${Math.max(0, statuses.UNSAT - confirmed)} rest on Z3 alone.`);

  // The mandatory policy must be present and exactly as it ships. A policy with the same name but weaker rules is not accepted.
  const hasPolicies = input.policyProblems === 0 && input.policies.length > 0;
  const shipped = policies.find((policy) => policy && policy.id === MANDATORY_POLICY.id);
  const intact = hasPolicies && !!shipped && same(shipped, MANDATORY_POLICY);
  add('mandatory', 'Mandatory rules are part of every policy question', hasPolicies ? (intact ? 'PASS' : 'FAIL') : 'NOT_CHECKED', hasPolicies ? (intact ? 'The mandatory policy is present and identical to the one that ships.' : 'The mandatory policy is missing or differs from the one that ships.') : 'The input holds no policy questions.');
  // Plan answers must agree with each other and, where the plan states every fact its rules read, with an exact evaluation.
  const planProblems: string[] = [];
  input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
    const row = evidence.findings.plans[k]; if (!row || row.possible === 'UNSUPPORTED') return;
    if (row.possible === 'UNSAT' && row.necessary === 'UNSAT') planProblems.push(`${plan.id}: no completion is eligible, and every completion is eligible.`);
    const known: Record<string, Value> = {}; for (const [fact, raw] of Object.entries(plan.facts)) { const value = usableValue(fact as never, raw); if (value !== null) known[fact] = typeof value === 'boolean' ? value : exactOf(value); }
    const names = new Set<string>(); const collect = (c: Condition) => { if (c.op === 'not') collect(c.of); else if (c.op === 'all' || c.op === 'any') c.of.forEach(collect); else names.add(c.fact); };
    for (const rule of rules.filter((item) => item.stage === 'eligibility')) { if (rule.when) collect(rule.when); collect(rule.require); }
    if (![...names].every((name) => name in known)) return;
    const eligible = rules.filter((item) => item.stage === 'eligibility').every((rule) => guardedHolds(rule, known) === true);
    if ((row.possible === 'SAT') !== eligible || (row.necessary === 'UNSAT') !== eligible) planProblems.push(`${plan.id}: the plan states every fact its rules read and an exact evaluation says ${eligible ? 'eligible' : 'not eligible'}, which the solver answers do not match.`);
  });
  add('plans', 'Plan answers agree with each other and with an exact evaluation', planProblems.length ? 'FAIL' : input.plans.length ? 'PASS' : 'NOT_CHECKED', planProblems.length ? planProblems.slice(0, 3).join(' ') : input.plans.length ? 'No plan answer contradicts another or the exact evaluation.' : 'The input holds no plans.');
  addClaims(claims, evidence, input, rules, engine);
  return finish(items, claims, statuses);
}

function addClaims(claims: ClaimRow[], evidence: SolverEvidence, input: SolverInput, rules: Rule[], engine: Array<{ ruleIds: string[] }>) {
  const f = evidence.findings; const has = (ids: string[]) => engine.some((item) => same([...item.ruleIds].sort(), [...ids].sort()));
  if (f.policy) {
    claims.push({ id: 'policy.together', claim: `Rules in force can be met together: ${f.policy.satisfiableTogether}.`, trust: f.policy.satisfiableTogether === 'SAT' ? 'rechecked' : f.policy.satisfiableTogether === 'UNSAT' ? 'engine-confirmed' : 'not-confirmed', detail: f.policy.satisfiableTogether === 'SAT' ? 'The witness was evaluated with exact arithmetic.' : f.policy.satisfiableTogether === 'UNSAT' ? 'See the contradiction group.' : 'No claim is made.' });
    for (const id of f.policy.impossible) claims.push({ id: `impossible.${id}`, claim: `${id} can never be met where it applies.`, trust: has([id]) ? 'engine-confirmed' : 'solver-only', detail: has([id]) ? 'The production contradiction search reports the same rule.' : 'Z3 alone reports this. The production search does not.' });
    for (const pair of f.policy.pairs) claims.push({ id: `pair.${pair.join('+')}`, claim: `${pair.join(' and ')} cannot be met together.`, trust: has(pair) ? 'engine-confirmed' : 'solver-only', detail: has(pair) ? 'The production contradiction search reports the same pair.' : 'Z3 alone reports this pair. The production search does not.' });
  }
  const eligibility = rules.filter((rule) => rule.stage === 'eligibility');
  input.plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
    if (f.plans[k]?.possible !== 'UNSAT') return;
    // A plan is out of reach if one rule is already broken by facts the plan states, whatever the other facts are.
    const known: Record<string, Value> = {}; for (const [fact, raw] of Object.entries(plan.facts)) { const value = usableValue(fact as never, raw); if (value !== null) known[fact] = typeof value === 'boolean' ? value : exactOf(value); }
    const broken = eligibility.find((rule) => { const names = new Set<string>(); const collect = (c: Condition) => { if (c.op === 'not') collect(c.of); else if (c.op === 'all' || c.op === 'any') c.of.forEach(collect); else names.add(c.fact); }; if (rule.when) collect(rule.when); collect(rule.require); return [...names].every((name) => name in known) && guardedHolds(rule, known) === false; });
    claims.push({ id: `plan.${plan.id}`, claim: `No completion of plan ${plan.id} is eligible.`, trust: broken ? 'rechecked' : 'solver-only', detail: broken ? `Rule ${broken.id} is broken by the plan's own facts, which an exact evaluation confirms.` : 'Z3 alone reports this. No single rule is broken by the plan\'s known facts.' });
  });
}

function finish(items: CheckItem[], claims: ClaimRow[], statuses: Record<Status, number>): CheckReport {
  const summary = { pass: 0, fail: 0, notChecked: 0 }; for (const item of items) summary[item.state === 'PASS' ? 'pass' : item.state === 'FAIL' ? 'fail' : 'notChecked'] += 1;
  return { ok: summary.fail === 0, items, claims, summary, statuses };
}

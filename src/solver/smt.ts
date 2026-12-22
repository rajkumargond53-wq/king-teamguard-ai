/**
 * Turns KDPL policies, plan facts, dependency graphs and decision timelines into SMT-LIB text.
 *
 * The same text is hashed, shown to people, run by Z3 and rebuilt by the checker. Because the
 * output depends only on the input and the encoding version, anyone can regenerate every
 * query and confirm that the solver was asked what the evidence says it was asked.
 *
 * The semantics are those of the production symbolic core (src/quant/symbolic.ts), read
 * in classical two-valued logic. See MODEL_SEMANTICS in spec.ts for the exact differences.
 */
import { FACTS, orderedRules, type Condition, type FactName, type Policy, type Rule } from '../quant/symbolic.js';
import { sha256Hex } from '../passport/sha256';
import { canonical } from '../passport/canonical';
import { ADJUSTABLE, ENCODING_VERSION, FORECAST, SOLVER_LIMITS, type LifecycleInput, type PlanFacts, type ScheduleInput, type Sort, type SmtQuery, type SolverInput, type Var } from './spec';

type Comparison = Extract<Condition, { fact: FactName }>;
const kindOf = (fact: FactName) => FACTS[fact] as { kind: string; whole?: boolean };
const sortOf = (fact: FactName): Sort => kindOf(fact).kind === 'flag' ? 'Bool' : kindOf(fact).whole ? 'Int' : 'Real';

/** The shortest decimal that reads back as the same double, written without an exponent. SMT-LIB decimals are exact. */
export function decimal(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError('A finite number is expected.');
  const raw = String(Math.abs(value)); let text = raw;
  const match = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(raw);
  if (match) {
    const [, whole, fraction = '', exponent] = match; const digits = whole + fraction; const point = whole.length + Number(exponent);
    text = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  if (!text.includes('.')) text += '.0';
  return value < 0 && Number(text) !== 0 ? `(- ${text})` : text;
}
const real = (value: number) => decimal(value);
const integer = (value: number) => value < 0 ? `(- ${Math.abs(value)})` : String(value);

const OP = { gte: '>=', lte: '<=', gt: '>', lt: '<', eq: '=' } as const;
/** One comparison. Integers are lifted to reals so that a fractional limit keeps its exact meaning. */
function compare(item: Comparison): string {
  if (sortOf(item.fact) === 'Bool') return item.value ? item.fact : `(not ${item.fact})`;
  const left = sortOf(item.fact) === 'Int' ? `(to_real ${item.fact})` : item.fact;
  return `(${OP[item.op]} ${left} ${real(item.value as number)})`;
}
export function cond(condition: Condition): string {
  if (condition.op === 'not') return `(not ${cond(condition.of)})`;
  if (condition.op === 'all' || condition.op === 'any') return condition.of.length === 1 ? cond(condition.of[0]) : `(${condition.op === 'all' ? 'and' : 'or'} ${condition.of.map(cond).join(' ')})`;
  return compare(condition);
}
const walk = (condition: Condition, into: Set<FactName>): Set<FactName> => { if (condition.op === 'not') walk(condition.of, into); else if (condition.op === 'all' || condition.op === 'any') condition.of.forEach((item) => walk(item, into)); else into.add(condition.fact); return into; };
const factsOfRule = (rule: Rule, into = new Set<FactName>()) => { if (rule.when) walk(rule.when, into); walk(rule.require, into); rule.evidence.forEach((name) => into.add(name)); return into; };
const factsInFormulas = (rule: Rule) => { const into = new Set<FactName>(); if (rule.when) walk(rule.when, into); walk(rule.require, into); return into; };
export const applies = (rule: Rule) => rule.when ? cond(rule.when) : 'true';
export const met = (rule: Rule) => cond(rule.require);
const guarded = (rule: Rule) => rule.when ? `(=> ${cond(rule.when)} ${cond(rule.require)})` : cond(rule.require);

const header = (id: string, title: string) => `; ${ENCODING_VERSION} ${id}: ${title}\n(set-logic QF_LIRA)\n`;
function declare(facts: Iterable<FactName>): { lines: string[]; vars: Var[] } {
  const names = [...new Set(facts)].sort(); const lines: string[] = []; const vars: Var[] = [];
  for (const name of names) {
    const sort = sortOf(name); vars.push({ name, sort }); lines.push(`(declare-const ${name} ${sort})`);
    // The same range the evaluator treats as usable.
    if (sort === 'Int') lines.push(`(assert (>= ${name} 0))`);
    else if (sort === 'Real') lines.push(`(assert (>= ${name} 0.0))`, ...(kindOf(name).kind === 'share' ? [`(assert (<= ${name} 1.0))`] : []));
  }
  return { lines, vars };
}
function checkQuery(id: string, family: SmtQuery['family'], title: string, facts: Iterable<FactName>, asserts: string[]): SmtQuery {
  const { lines, vars } = declare(facts);
  return { id, family, kind: 'check', title, vars, script: `${header(id, title)}${[...lines, ...asserts.map((item) => `(assert ${item})`)].join('\n')}\n(check-sat)\n(get-model)\n` };
}

/* ---------- Policy questions ---------- */

export function policyQueries(policies: Policy[]): SmtQuery[] {
  const rules = orderedRules(policies).map(({ rule }) => rule);
  const out: SmtQuery[] = []; const all = new Set<FactName>(); rules.forEach((rule) => factsOfRule(rule, all));
  const label = (index: number) => rules[index].id;
  // The whole set, with one guard per rule so that a contradiction names the rules that cause it.
  {
    const { lines, vars } = declare(all); const guards = rules.map((rule, index) => ({ name: `a${index}`, label: rule.id }));
    const id = 'policy.together'; const title = 'Can any plan satisfy every rule in force, where each rule applies?';
    const body = [...lines, ...guards.map(({ name }) => `(declare-const ${name} Bool)`), ...rules.map((rule, index) => `(assert (=> a${index} ${guarded(rule)}))`)];
    out.push({ id, family: 'policy', kind: 'core', title, vars, guards, script: `${header(id, title)}${rules.map((rule, index) => `; a${index} = ${rule.id}`).join('\n')}\n${body.join('\n')}\n(check-sat-assuming (${guards.map(({ name }) => name).join(' ')}))\n(get-model)\n` });
  }
  const eligibility = rules.filter((rule) => rule.stage === 'eligibility');
  out.push(checkQuery('policy.eligibility', 'policy', 'Can any plan satisfy every eligibility rule in force?', all, eligibility.map(guarded)));
  rules.forEach((rule, index) => {
    const facts = factsOfRule(rule);
    if (rule.when) out.push(checkQuery(`rule.${index}.applies`, 'policy', `Can “${label(index)}” apply to some plan?`, facts, [applies(rule)]));
    out.push(checkQuery(`rule.${index}.met`, 'policy', `Can “${label(index)}” be met where it applies?`, facts, [applies(rule), met(rule)]));
  });
  let pairs = 0; let capped = false;
  rules.forEach((a, i) => {
    const shared = factsInFormulas(a);
    rules.slice(i + 1).forEach((b, offset) => {
      const j = i + 1 + offset; if (![...factsInFormulas(b)].some((fact) => shared.has(fact))) return;
      // Past the bound no more pair questions are written. One marker says so, so that nothing is silently dropped.
      if (pairs >= SOLVER_LIMITS.pairQueries) { if (!capped) { capped = true; out.push({ ...checkQuery('pair.limit', 'policy', 'Rule pair questions beyond the bounded budget', [], []), unsupported: `More than ${SOLVER_LIMITS.pairQueries / 3} rule pairs share facts. The pairs after the first ${SOLVER_LIMITS.pairQueries / 3} were not asked.` }); } return; }
      const facts = factsOfRule(b, factsOfRule(a)); const both = [applies(a), applies(b)];
      out.push(checkQuery(`pair.${i}.${j}.both`, 'policy', `Can “${label(i)}” and “${label(j)}” be met together where both apply?`, facts, [...both, met(a), met(b)]));
      out.push(checkQuery(`pair.${i}.${j}.first`, 'policy', `Can “${label(i)}” be met where both apply?`, facts, [...both, met(a)]));
      out.push(checkQuery(`pair.${i}.${j}.second`, 'policy', `Can “${label(j)}” be met where both apply?`, facts, [...both, met(b)]));
      pairs += 3;
    });
  });
  return out;
}

/* ---------- Plan questions ---------- */

/** A fact the evaluator treats as a known number or flag. Anything else is a free variable here. */
export function usableValue(fact: FactName, value: unknown): number | boolean | null {
  const { kind, whole } = kindOf(fact);
  if (kind === 'flag') return typeof value === 'boolean' ? value : null;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && (kind !== 'share' || value <= 1) && (!whole || Number.isInteger(value)) ? value : null;
}
const pin = (fact: FactName, value: number | boolean) => sortOf(fact) === 'Bool' ? (value ? fact : `(not ${fact})`) : sortOf(fact) === 'Int' ? `(= ${fact} ${integer(value as number)})` : `(= ${fact} ${real(value as number)})`;

export function planQueries(policies: Policy[], plans: PlanFacts[]): SmtQuery[] {
  const rules = orderedRules(policies).map(({ rule }) => rule).filter((rule) => rule.stage === 'eligibility');
  const used = new Set<FactName>(); rules.forEach((rule) => factsOfRule(rule, used));
  const out: SmtQuery[] = [];
  plans.slice(0, SOLVER_LIMITS.plans).forEach((plan, k) => {
    const known = [...used].flatMap((fact) => { const value = usableValue(fact, plan.facts[fact]); return value === null ? [] : [[fact, value] as const]; });
    const pins = known.map(([fact, value]) => pin(fact, value));
    out.push(checkQuery(`plan.${k}.possible`, 'plan', `Is some completion of plan “${plan.id}” eligible?`, used, [...rules.map(guarded), ...pins]));
    out.push(checkQuery(`plan.${k}.necessary`, 'plan', `Does every completion of plan “${plan.id}” break an eligibility rule?`, used, [`(not (and true ${rules.map(guarded).join(' ')}))`, ...pins]));
    if (plan.eligibility === 'ELIGIBLE') return;
    for (const [suffix, free, title] of [['fixA', new Set<string>(ADJUSTABLE), 'Which fewest decisions would make this plan eligible, holding evidence and forecast as observed?'], ['fixB', new Set<string>([...ADJUSTABLE, ...FORECAST]), 'Which decisions and forecast values would make this plan eligible, holding evidence as observed?']] as const) {
      const { lines, vars } = declare(used); const kept = known.filter(([fact]) => !free.has(fact));
      const softs = known.filter(([fact]) => free.has(fact));
      const distance = softs.filter(([fact]) => sortOf(fact) !== 'Bool').map(([fact, value]) => `(ite (>= ${sortOf(fact) === 'Int' ? `(to_real ${fact})` : fact} ${real(value as number)}) (- ${sortOf(fact) === 'Int' ? `(to_real ${fact})` : fact} ${real(value as number)}) (- ${real(value as number)} ${sortOf(fact) === 'Int' ? `(to_real ${fact})` : fact}))`);
      const id = `plan.${k}.${suffix}`;
      const body = [...lines, ...rules.map((rule) => `(assert ${guarded(rule)})`), ...kept.map(([fact, value]) => `(assert ${pin(fact, value)})`),
        ...softs.map(([fact, value]) => `(assert-soft ${pin(fact, value)} :weight 1 :id keep)`), ...(distance.length ? [`(minimize (+ 0.0 ${distance.join(' ')}))`] : [])];
      out.push({ id, family: 'plan', kind: 'optimize', title, vars, script: `${header(id, title)}${body.join('\n')}\n(check-sat)\n(get-objectives)\n(get-model)\n` });
    }
  });
  return out;
}

/* ---------- Schedule (dependency) questions ---------- */

const safe = (key: string) => `i${key.replace(/[^A-Za-z0-9]/g, '_')}`;

export function scheduleQueries(input: ScheduleInput): SmtQuery[] {
  const { issues, edges, durations } = input; const out: SmtQuery[] = [];
  const unsupported = issues.length > SOLVER_LIMITS.issues || edges.length > SOLVER_LIMITS.edges ? `The graph has more than ${SOLVER_LIMITS.issues} issues or ${SOLVER_LIMITS.edges} links, beyond the bounded budget.` : issues.some((key) => !durations[key]) ? 'Some issues have no duration, so the schedule is not defined.' : issues.length === 0 ? 'The graph has no issues.' : null;
  const names = new Map(issues.map((key) => [key, safe(key)])); const distinct = new Set(names.values()).size === issues.length;
  const ask = (id: string, title: string, kind: SmtQuery['kind'], vars: Var[], body: string[], tail: string): SmtQuery => ({ id, family: 'schedule', kind, title, vars, ...(unsupported || !distinct ? { unsupported: unsupported ?? 'Two issue keys map to one solver name.' } : {}), script: `${header(id, title)}${issues.map((key) => `; ${names.get(key)} = ${key}`).join('\n')}\n${body.join('\n')}\n${tail}` });
  const rank = issues.map((key) => names.get(key)!);
  // Strict ranks exist if and only if the blocking links have no cycle.
  out.push(ask('schedule.acyclic', 'Can the issues be ordered so that every blocker comes first?', 'core', rank.map((name) => ({ name: `r_${name}`, sort: 'Int' as const })),
    [...rank.map((name) => `(declare-const r_${name} Int)`), ...edges.map(([p, s], index) => `(declare-const e${index} Bool)\n(assert (=> e${index} (< r_${names.get(p)} r_${names.get(s)})))`)], `(check-sat-assuming (${edges.map((_, index) => `e${index}`).join(' ')}))\n(get-model)\n`));
  out[out.length - 1].guards = edges.map(([p, s], index) => ({ name: `e${index}`, label: `${p} blocks ${s}` }));
  const variants = ['optimistic', 'mostLikely', 'pessimistic'] as const;
  for (const variant of variants) {
    const d = (key: string) => real(durations[key]?.[variant] ?? 0);
    const base = [...rank.map((name) => `(declare-const s_${name} Real)\n(assert (>= s_${name} 0.0))`), '(declare-const makespan Real)',
      ...edges.map(([p, s]) => `(assert (>= s_${names.get(s)} (+ s_${names.get(p)} ${d(p)})))`), ...issues.map((key) => `(assert (>= makespan (+ s_${names.get(key)} ${d(key)})))`)];
    const vars: Var[] = [...rank.map((name) => ({ name: `s_${name}`, sort: 'Real' as const })), { name: 'makespan', sort: 'Real' }];
    out.push(ask(`schedule.makespan.${variant}`, `What is the shortest finish time if every duration is its ${variant} value?`, 'optimize', vars, [...base, '(minimize makespan)'], '(check-sat)\n(get-objectives)\n(get-model)\n'));
    if (input.remainingDays !== null) out.push(ask(`schedule.deadline.${variant}`, `Can the work finish within ${input.remainingDays} business days if every duration is its ${variant} value?`, 'check', vars, [...base, `(assert (<= makespan ${real(input.remainingDays)}))`], '(check-sat)\n(get-model)\n'));
  }
  return out;
}

/* ---------- Lifecycle (temporal) questions ---------- */

const APPROVES = new Set(['APPROVAL_RECORDED', 'PLAN_APPROVAL_RECORDED']);
const STARTS = new Set(['EXECUTION_INTENT']);
export const isApproval = (eventType: string) => APPROVES.has(eventType);
export const isStart = (eventType: string) => STARTS.has(eventType);
/** Only a decision that waits for approval, or has enough approvals and has not started, can still gain approvals or a start. */
const OPEN = new Set(['PENDING_APPROVAL', 'APPROVED']);
export const isTerminalStatus = (status: string | null) => status === null || !OPEN.has(status);

export function lifecycleQueries(decisions: LifecycleInput[]): SmtQuery[] {
  const out: SmtQuery[] = [];
  decisions.slice(0, SOLVER_LIMITS.decisions).forEach((decision, k) => {
    const events = decision.events.slice(0, SOLVER_LIMITS.eventsPerDecision);
    const why = decision.expiresAt === null ? 'The expiry is not bound to the ledger, so no time question can be asked.' : decision.events.length > SOLVER_LIMITS.eventsPerDecision ? 'The decision has too many events for the bounded budget.' : events.length === 0 ? 'The decision has no events.' : undefined;
    const names = events.map((_, index) => `t${index}`); const guards: NonNullable<SmtQuery['guards']> = [];
    const body = [...names.map((name) => `(declare-const ${name} Int)`), ...events.map((event, index) => `(assert (= t${index} ${integer(event.at)}))`), `(declare-const expiry Int)`, `(assert (= expiry ${integer(decision.expiresAt ?? 0)}))`];
    // Each rule of the lifecycle that involves time is one guarded constraint, so a failure names it.
    events.forEach((event, index) => {
      if (index > 0) { guards.push({ name: `g${guards.length}`, label: `event ${events[index - 1].sequence} is not after event ${event.sequence}` }); body.push(`(declare-const g${guards.length - 1} Bool)\n(assert (=> g${guards.length - 1} (<= t${index - 1} t${index})))`); }
      if (isApproval(event.eventType) || isStart(event.eventType)) { guards.push({ name: `g${guards.length}`, label: `${event.eventType} at event ${event.sequence} is not before the expiry` }); body.push(`(declare-const g${guards.length - 1} Bool)\n(assert (=> g${guards.length - 1} (< t${index} expiry)))`); }
    });
    const id = `life.${k}.consistent`; const title = `Do the recorded times of decision “${decision.decisionId}” obey the lifecycle rules?`;
    out.push({ id, family: 'lifecycle', kind: 'core', title, vars: [], guards, ...(why ? { unsupported: why } : {}), script: `${header(id, title)}${body.join('\n')}\n(check-sat-assuming (${guards.map(({ name }) => name).join(' ')}))\n` });
    // A decision still open can be finished only if every missing approval and the start fit before the expiry.
    const open = !isTerminalStatus(decision.finalStatus); const missing = Math.max(0, (decision.requiredApprovals ?? 0) - events.filter((event) => isApproval(event.eventType)).length);
    const last = events.length ? events[events.length - 1].at : decision.asOf; const from = Math.max(last, decision.asOf);
    const steps = Array.from({ length: missing + 1 }, (_, index) => `x${index}`);
    const wid = `life.${k}.window`; const wtitle = `Can decision “${decision.decisionId}” still collect ${missing} approval${missing === 1 ? '' : 's'} and start before it expires?`;
    out.push({ id: wid, family: 'lifecycle', kind: 'check', title: wtitle, vars: steps.map((name) => ({ name, sort: 'Int' as const })),
      ...(why ? { unsupported: why } : decision.requiredApprovals === null ? { unsupported: 'The approval count is not bound to the ledger.' } : !open ? { unsupported: 'The decision is already finished, so no further time is needed.' } : {}),
      script: `${header(wid, wtitle)}${[...steps.map((name) => `(declare-const ${name} Int)`), `(assert (>= x0 ${integer(from)}))`, ...steps.slice(1).map((name, index) => `(assert (>= ${name} x${index}))`), `(assert (< ${steps[steps.length - 1]} ${integer(decision.expiresAt ?? 0)}))`].join('\n')}\n(check-sat)\n(get-model)\n` });
  });
  return out;
}

/* ---------- Everything ---------- */

export interface QueryPlan { queries: SmtQuery[]; digest: string }
export function planOf(queries: SmtQuery[]): QueryPlan {
  return { queries, digest: sha256Hex(canonical(queries.map((query) => [query.id, query.kind, query.unsupported ?? null, sha256Hex(query.script)]))) };
}
export function inputDigest(input: SolverInput): string { return sha256Hex(canonical(input)); }

export function buildQueries(input: SolverInput): QueryPlan {
  const policies = input.policies as Policy[];
  const queries: SmtQuery[] = [];
  if (input.policyProblems === 0 && policies.length) {
    queries.push(...policyQueries(policies), ...planQueries(policies, input.plans));
  }
  if (input.schedule) queries.push(...scheduleQueries(input.schedule));
  queries.push(...lifecycleQueries(input.lifecycle));
  if (queries.length > SOLVER_LIMITS.queries) throw new RangeError(`More than ${SOLVER_LIMITS.queries} solver questions.`);
  return planOf(queries);
}

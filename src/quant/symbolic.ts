/**
 * KING symbolic policy core.
 *
 * Policies are data. Each rule compares named facts with fixed limits, and this
 * file says whether a tested plan satisfies every rule. It calculates no chance
 * and changes no simulated figure: the mathematics stays in the engine.
 *
 * Three properties matter most:
 *
 * 1. Rules only add requirements. No rule can waive another one, so a user policy
 *    cannot weaken the mandatory rules. They are added here, not by the caller.
 * 2. A missing fact is UNKNOWN. UNKNOWN never counts as satisfied.
 * 3. Everything is bounded. Conditions are plain data with a fixed vocabulary.
 *    No text is ever run as code.
 *
 * This is not a theorem prover. The conflict check covers exactly the conditions
 * below, where every comparison sets one fact against one constant.
 *
 * It has no Node dependency, because the page uses the same code as the server.
 */
import { percentText } from './interpretation.js';

export const SYMBOLIC_VERSION = 'king-symbolic.1.0.0';
export const POLICY_SCHEMA = 'king-policy.1.0.0';
export const LIMITS = { policies: 4, rules: 64, depth: 4, nodes: 32, children: 8, text: 200, magnitude: 1_000_000_000, /** Value combinations tried in one conflict question. */ cases: 20_000, /** Rule evaluations spent on all conflict questions together. */ steps: 400_000 };

type FactKind = 'share' | 'count' | 'days' | 'hours' | 'money' | 'flag';
type FactSpec = { label: string; kind: FactKind; /** Only whole numbers are possible. */ whole?: boolean };
/** Every fact a rule may name. A fact outside this list does not exist. */
export const FACTS = {
  chanceOnPlanDate: { label: 'chance of meeting the plan’s date', kind: 'share' },
  chanceOnOriginalDate: { label: 'chance of meeting the original date', kind: 'share' },
  deadlineMoveDays: { label: 'business days the deadline moves', kind: 'days', whole: true },
  unconfirmedOverlaps: { label: 'overlaps without a recorded reason', kind: 'count', whole: true },
  changeCount: { label: 'changes made together', kind: 'count', whole: true },
  overtimeDays: { label: 'extra capacity days', kind: 'days' },
  cost: { label: 'cost', kind: 'money' },
  scopeAuthorized: { label: 'every issue in the change is in the evidence this user may read', kind: 'flag' },
  mandatoryScopeKept: { label: 'only work marked optional is deferred', kind: 'flag' },
  withinEngineLimits: { label: 'the change passed the engine’s feasibility checks', kind: 'flag' },
  evidenceComplete: { label: 'all requested evidence was read', kind: 'flag' },
  evidenceIsLive: { label: 'the evidence comes from Jira', kind: 'flag' },
  evidenceAgeHours: { label: 'age of the evidence', kind: 'hours' },
  receiptVerified: { label: 'the receipt was verified', kind: 'flag' },
  approvalsRecorded: { label: 'approvals recorded', kind: 'count', whole: true },
  proposerApproved: { label: 'the proposer approved their own plan', kind: 'flag' },
} as const satisfies Record<string, FactSpec>;
export type FactName = keyof typeof FACTS;
const specOf = (fact: FactName): FactSpec => FACTS[fact];

/** Null means missing. Two sources that disagree are kept as a disagreement. */
export type Observed = number | boolean | null | { conflicting: Array<number | boolean> };
export type Facts = Partial<Record<FactName, Observed>>;

export type Condition =
  | { op: 'gte' | 'lte' | 'gt' | 'lt'; fact: FactName; value: number }
  | { op: 'eq'; fact: FactName; value: number | boolean }
  | { op: 'all'; of: Condition[] }
  | { op: 'any'; of: Condition[] }
  | { op: 'not'; of: Condition };
export interface Rule {
  /** Stable. Saved traces refer to it, so a changed meaning needs a new policy version. */
  id: string;
  title: string;
  /** Eligibility: may the plan be put forward? Authorization: has it been approved? */
  stage: 'eligibility' | 'authorization';
  /** Higher is evaluated and reported first. It never lets one rule cancel another. */
  priority: number;
  /** The rule applies only when this holds. Absent means always. */
  when?: Condition;
  require: Condition;
  /** Facts that must be known even where the condition could be settled without them. */
  evidence: FactName[];
  /** One sentence for the reader when the rule is not satisfied. */
  failure: string;
}
export type PolicySource = 'built-in' | 'user-limits' | 'organization';
export interface Policy { schemaVersion: typeof POLICY_SCHEMA; id: string; version: string; provenance: { source: PolicySource; description: string }; rules: Rule[] }

export type Outcome = 'SATISFIED' | 'VIOLATED' | 'UNKNOWN' | 'CONFLICT';
export type PolicyProblem = { code: 'malformed' | 'unsupported' | 'reserved' | 'duplicate' | 'too-large'; at: string; message: string };
export type Conflict = { kind: 'impossible-requirement' | 'incompatible-thresholds' | 'contradictory-rules'; ruleIds: string[]; explanation: string };
export interface ConflictReport {
  /** Proven for every possible value of the facts. */
  conflicts: Conflict[];
  /** Too many cases to settle within the bound. This is neither a conflict nor a pass. */
  undecided: Array<{ ruleIds: string[]; reason: string }>;
}
export interface RulesInForce { policies: Policy[]; problems: PolicyProblem[]; report: ConflictReport }
export type TraceEntry = { ruleId: string; policyId: string; policyVersion: string; stage: Rule['stage']; applies: boolean | null; outcome: Outcome | null };
export interface Evaluation {
  /** Worst eligibility outcome. It says nothing about the chance of delivery. */
  outcome: Outcome;
  eligibility: 'ELIGIBLE' | 'WITHHELD';
  /** Rules that withhold the plan, in order of precedence. */
  withheldBy: string[];
  /** Approval is a separate question. This engine can never grant it. */
  authorization: { state: 'NOT_AUTHORIZED' | 'APPROVALS_RECORDED'; approvalsRequired: number; outstanding: string[] };
  trace: TraceEntry[];
}

const atom = (fact: FactName, op: 'gte' | 'lte' | 'gt' | 'lt', value: number): Condition => ({ op, fact, value });
const is = (fact: FactName, value: boolean): Condition => ({ op: 'eq', fact, value });

/** Hours after which Jira evidence is too old. The approval service uses the same limit. */
export const MAX_EVIDENCE_AGE_HOURS = 24;
/** Always in force. A caller can neither leave these out nor change them. */
export const MANDATORY_POLICY: Policy = {
  schemaVersion: POLICY_SCHEMA, id: 'king.mandatory', version: '1.0.0',
  provenance: { source: 'built-in', description: 'Security, evidence and approval rules that ship with TeamGuard.' },
  rules: [
    { id: 'king.scope-authorized', title: 'The change stays inside the authorized scope', stage: 'eligibility', priority: 900, require: is('scopeAuthorized', true), evidence: ['scopeAuthorized'], failure: 'The change names work outside the evidence this user may read.' },
    { id: 'king.evidence-complete', title: 'The evidence is complete', stage: 'eligibility', priority: 800, require: is('evidenceComplete', true), evidence: ['evidenceComplete'], failure: 'Only part of the requested evidence was read.' },
    { id: 'king.evidence-fresh', title: 'Jira evidence is recent', stage: 'eligibility', priority: 790, when: is('evidenceIsLive', true), require: atom('evidenceAgeHours', 'lte', MAX_EVIDENCE_AGE_HOURS), evidence: ['evidenceAgeHours'], failure: 'The Jira evidence is too old. Run the search again.' },
    { id: 'king.engine-limits', title: 'The change is feasible in the model', stage: 'eligibility', priority: 700, require: is('withinEngineLimits', true), evidence: ['withinEngineLimits'], failure: 'The engine refused this change.' },
    { id: 'king.overlap-confirmed', title: 'Every overlap has a recorded reason', stage: 'eligibility', priority: 690, require: atom('unconfirmedOverlaps', 'lte', 0), evidence: ['unconfirmedOverlaps'], failure: 'No person has recorded why the linked work can overlap.' },
    { id: 'king.original-date-shown', title: 'A moved deadline also shows the original date', stage: 'eligibility', priority: 600, when: atom('deadlineMoveDays', 'gt', 0), require: atom('chanceOnOriginalDate', 'gte', 0), evidence: ['chanceOnOriginalDate'], failure: 'The chance of meeting the original date is missing.' },
    { id: 'king.approval-independent', title: 'The proposer does not approve their own plan', stage: 'authorization', priority: 500, require: is('proposerApproved', false), evidence: ['proposerApproved'], failure: 'The person who proposed a plan cannot approve it.' },
    { id: 'king.approval-human', title: 'A person approves the plan', stage: 'authorization', priority: 490, require: atom('approvalsRecorded', 'gte', 1), evidence: ['approvalsRecorded'], failure: 'No person has approved this plan.' },
  ],
};

/* ---------- Reading untrusted policies ---------- */

const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
class Refused extends Error { constructor(readonly code: PolicyProblem['code'], readonly at: string, message: string) { super(message); } }

/** Unknown fields are refused, so a misspelled limit is never ignored in silence. */
function fields(value: unknown, at: string, names: string[], optional: string[] = []): Record<string, unknown> {
  if (!isObject(value)) throw new Refused('malformed', at, 'An object is expected here.');
  const extra = Object.keys(value).find((key) => !names.includes(key) && !optional.includes(key));
  if (extra !== undefined) throw new Refused('unsupported', at, 'This object has a field that the policy language does not support.');
  if (names.some((name) => !Object.hasOwn(value, name))) throw new Refused('malformed', at, `These fields are required: ${names.join(', ')}.`);
  return value;
}
function text(value: unknown, at: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > LIMITS.text || /[\u0000-\u001f\u007f]/.test(value)) throw new Refused('malformed', at, `One line of text with at most ${LIMITS.text} characters is expected here.`);
  return value;
}
function factName(value: unknown, at: string): FactName {
  if (typeof value !== 'string' || !Object.hasOwn(FACTS, value)) throw new Refused('unsupported', at, 'This fact is not part of the policy language.');
  return value as FactName;
}
/** Copies a condition field by field. The depth limit also stops circular objects. */
function readCondition(value: unknown, at: string, depth: number, size: { nodes: number }): Condition {
  if (depth > LIMITS.depth || ++size.nodes > LIMITS.nodes) throw new Refused('too-large', at, `A condition may have ${LIMITS.depth} levels and ${LIMITS.nodes} parts.`);
  const op = isObject(value) ? value.op : undefined;
  if (op === 'all' || op === 'any') {
    const { of } = fields(value, at, ['op', 'of']);
    if (!Array.isArray(of) || !of.length) throw new Refused('malformed', at, 'A group needs at least one condition.');
    if (of.length > LIMITS.children) throw new Refused('too-large', at, `A group may hold ${LIMITS.children} conditions.`);
    // Array.from also visits the empty places of a sparse array.
    return { op, of: Array.from(of, (item, index) => readCondition(item, `${at}.${index}`, depth + 1, size)) };
  }
  if (op === 'not') return { op, of: readCondition(fields(value, at, ['op', 'of']).of, `${at}.not`, depth + 1, size) };
  if (op !== 'gte' && op !== 'lte' && op !== 'gt' && op !== 'lt' && op !== 'eq') throw new Refused(isObject(value) && typeof op === 'string' ? 'unsupported' : 'malformed', at, 'This operator is not part of the policy language.');
  const raw = fields(value, at, ['op', 'fact', 'value']); const fact = factName(raw.fact, at); const flag = specOf(fact).kind === 'flag';
  if (isObject(raw.value)) throw new Refused('unsupported', at, 'A fact can be compared with a fixed limit only.');
  if (flag) { if (op !== 'eq' || typeof raw.value !== 'boolean') throw new Refused('malformed', at, 'This fact is yes or no, so it needs “eq” and true or false.'); return { op, fact, value: raw.value }; }
  if (typeof raw.value !== 'number' || !Number.isFinite(raw.value) || Math.abs(raw.value) > LIMITS.magnitude) throw new Refused('malformed', at, 'A finite number is expected here.');
  return { op, fact, value: raw.value } as Condition;
}
function readPolicy(value: unknown, at: string, sources: PolicySource[]): Policy {
  const raw = fields(value, at, ['schemaVersion', 'id', 'version', 'provenance', 'rules']);
  if (raw.schemaVersion !== POLICY_SCHEMA) throw new Refused('unsupported', at, 'This policy schema version is not supported.');
  if (typeof raw.id !== 'string' || !ID.test(raw.id) || raw.id.length > 80) throw new Refused('malformed', at, 'The policy identifier is not valid.');
  if (typeof raw.version !== 'string' || !VERSION.test(raw.version)) throw new Refused('malformed', at, 'The policy version must look like 1.0.0.');
  const origin = fields(raw.provenance, `${at}.provenance`, ['source', 'description']);
  const source = sources.find((item) => item === origin.source);
  if (!source) throw new Refused('reserved', at, 'This policy claims an origin that it may not use.');
  // Reserved names keep a policy from passing for a mandatory one.
  const reserved = (id: string) => /^king(?:[.-]|$)/.test(id) || source === 'organization' && /^limits(?:[.-]|$)/.test(id);
  if (reserved(raw.id)) throw new Refused('reserved', at, 'This policy identifier is reserved.');
  if (!Array.isArray(raw.rules)) throw new Refused('malformed', at, 'A list of rules is expected here.');
  if (raw.rules.length > LIMITS.rules) throw new Refused('too-large', at, `At most ${LIMITS.rules} rules are supported.`);
  const rules = Array.from(raw.rules, (item, index): Rule => {
    const where = `${at}.rules.${index}`; const rule = fields(item, where, ['id', 'title', 'stage', 'priority', 'require', 'evidence', 'failure'], ['when']);
    if (typeof rule.id !== 'string' || !ID.test(rule.id) || rule.id.length > 80) throw new Refused('malformed', where, 'The rule identifier is not valid.');
    if (reserved(rule.id)) throw new Refused('reserved', where, 'This rule identifier is reserved.');
    if (rule.stage !== 'eligibility' && rule.stage !== 'authorization') throw new Refused('malformed', where, 'The stage must be eligibility or authorization.');
    if (!Number.isInteger(rule.priority) || (rule.priority as number) < 0 || (rule.priority as number) > 999) throw new Refused('malformed', where, 'The priority must be a whole number from 0 to 999.');
    if (!Array.isArray(rule.evidence) || !rule.evidence.length || rule.evidence.length > Object.keys(FACTS).length) throw new Refused('malformed', where, 'A rule must name the evidence it needs.');
    const size = { nodes: 0 };
    return {
      id: rule.id, title: text(rule.title, `${where}.title`), stage: rule.stage, priority: rule.priority as number,
      ...(Object.hasOwn(rule, 'when') ? { when: readCondition(rule.when, `${where}.when`, 1, size) } : {}), require: readCondition(rule.require, `${where}.require`, 1, size),
      evidence: [...new Set(Array.from(rule.evidence, (name) => factName(name, `${where}.evidence`)))].sort(), failure: text(rule.failure, `${where}.failure`),
    };
  });
  return { schemaVersion: POLICY_SCHEMA, id: raw.id, version: raw.version, provenance: { source, description: text(origin.description, `${at}.provenance`) }, rules };
}

const RANK: Record<PolicySource, number> = { 'built-in': 0, 'user-limits': 1, organization: 2 };
const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
/** One fixed order: mandatory rules, then the user's limits, then other policies. */
export function orderedRules(policies: Policy[]): Array<{ rule: Rule; policy: Policy }> {
  return policies.flatMap((policy) => policy.rules.map((rule) => ({ rule, policy })))
    .sort((a, b) => RANK[a.policy.provenance.source] - RANK[b.policy.provenance.source] || b.rule.priority - a.rule.priority || lexical(a.rule.id, b.rule.id));
}

/**
 * Put the mandatory rules in force together with any others. When one policy
 * cannot be read, nothing is guessed: the problem is kept and every plan is withheld.
 */
export function enforceRules(limits: unknown = null, organization: unknown = []): RulesInForce {
  const policies: Policy[] = [MANDATORY_POLICY]; const problems: PolicyProblem[] = [];
  const read = (value: unknown, at: string, source: PolicySource) => {
    try { policies.push(readPolicy(value, at, [source])); }
    catch (error) { problems.push(error instanceof Refused ? { code: error.code, at: error.at, message: error.message } : { code: 'malformed', at, message: 'This policy could not be read.' }); }
  };
  if (limits !== null) read(limits, 'limits', 'user-limits');
  if (!Array.isArray(organization)) problems.push({ code: 'malformed', at: 'organization', message: 'A list of policies is expected here.' });
  else if (organization.length > LIMITS.policies) problems.push({ code: 'too-large', at: 'organization', message: `At most ${LIMITS.policies} policies are supported.` });
  else Array.from(organization, (item, index) => read(item, `organization.${index}`, 'organization'));
  const ids = policies.flatMap((policy) => policy.rules.map((rule) => rule.id)); const names = policies.map((policy) => policy.id);
  if (ids.length > LIMITS.rules) problems.push({ code: 'too-large', at: 'rules', message: `At most ${LIMITS.rules} rules are supported in total.` });
  if (new Set(ids).size !== ids.length || new Set(names).size !== names.length) problems.push({ code: 'duplicate', at: 'rules', message: 'Two policies or rules share one identifier.' });
  policies.sort((a, b) => RANK[a.provenance.source] - RANK[b.provenance.source] || lexical(a.id, b.id));
  return { policies, problems, report: problems.length ? { conflicts: [], undecided: [] } : findConflicts(orderedRules(policies).map(({ rule }) => rule)) };
}

/* ---------- Evaluation with four truth values ---------- */

type Truth = 'true' | 'false' | 'unknown' | 'conflict';
const compare = (condition: Extract<Condition, { fact: FactName }>, value: number | boolean): boolean => {
  if (condition.op === 'eq') return value === condition.value;
  const left = value as number; const right = condition.value;
  return condition.op === 'gte' ? left >= right : condition.op === 'lte' ? left <= right : condition.op === 'gt' ? left > right : left < right;
};
/** A value outside its range is treated as missing. It proves nothing. */
function usable(fact: FactName, value: unknown): value is number | boolean {
  const { kind, whole } = specOf(fact);
  if (kind === 'flag') return typeof value === 'boolean';
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && (kind !== 'share' || value <= 1) && (!whole || Number.isInteger(value));
}
type Read = { state: 'known'; value: number | boolean } | { state: 'missing' } | { state: 'conflicting'; values: Array<number | boolean> };
function readFact(facts: Facts, fact: FactName): Read {
  const value = Object.hasOwn(facts, fact) ? facts[fact] : null;
  if (isObject(value) && Array.isArray(value.conflicting) && value.conflicting.length > 1 && value.conflicting.every((item) => usable(fact, item))) return { state: 'conflicting', values: value.conflicting };
  return usable(fact, value) ? { state: 'known', value } : { state: 'missing' };
}
function truth(condition: Condition, facts: Facts): Truth {
  if (condition.op === 'not') { const inner = truth(condition.of, facts); return inner === 'true' ? 'false' : inner === 'false' ? 'true' : inner; }
  if (condition.op === 'all' || condition.op === 'any') {
    const parts = condition.of.map((item) => truth(item, facts)); const settles = condition.op === 'all' ? 'false' : 'true';
    // One failed part settles "all", and one true part settles "any", whatever the rest is.
    return parts.includes(settles) ? settles : parts.includes('conflict') ? 'conflict' : parts.includes('unknown') ? 'unknown' : condition.op === 'all' ? 'true' : 'false';
  }
  const observed = readFact(facts, condition.fact);
  return observed.state === 'missing' ? 'unknown' : observed.state === 'conflicting' ? 'conflict' : compare(condition, observed.value) ? 'true' : 'false';
}
const OUTCOME: Record<Truth, Outcome> = { true: 'SATISFIED', false: 'VIOLATED', unknown: 'UNKNOWN', conflict: 'CONFLICT' };
function evaluateRule(rule: Rule, facts: Facts): { applies: boolean | null; outcome: Outcome | null } {
  const applies = rule.when ? truth(rule.when, facts) : 'true';
  if (applies === 'false') return { applies: false, outcome: null };
  // Whether the rule applies is itself undecided, so it cannot be skipped.
  if (applies !== 'true') return { applies: null, outcome: OUTCOME[applies] };
  const needed = rule.evidence.map((fact) => readFact(facts, fact).state);
  return { applies: true, outcome: needed.includes('conflicting') ? 'CONFLICT' : needed.includes('missing') ? 'UNKNOWN' : OUTCOME[truth(rule.require, facts)] };
}
const worst = (outcomes: Array<Outcome | null>): Outcome => (['CONFLICT', 'UNKNOWN', 'VIOLATED'] as const).find((item) => outcomes.includes(item)) ?? 'SATISFIED';

export function evaluateFacts(inForce: RulesInForce, facts: Facts): Evaluation {
  const rules = orderedRules(inForce.policies);
  const first = rules.map(({ rule }) => evaluateRule(rule, facts));
  const applied = new Set(rules.filter((_, index) => first[index].applies).map(({ rule }) => rule.id));
  // A proven contradiction counts only where its rules really apply to this plan.
  const clashing = new Set(inForce.report.conflicts.filter((item) => item.ruleIds.length > 2 || item.ruleIds.every((id) => applied.has(id))).flatMap((item) => item.ruleIds));
  return conclude(inForce, first.map(({ applies, outcome }, index) => ({ applies, outcome: applies && clashing.has(rules[index].rule.id) ? 'CONFLICT' : outcome })));
}

/**
 * What follows from the result of each rule, in the fixed rule order. A saved trace
 * goes through here as well, so reading one evaluates no rule a second time.
 */
export function conclude({ policies, problems }: Pick<RulesInForce, 'policies' | 'problems'>, results: Array<Pick<TraceEntry, 'applies' | 'outcome'>>): Evaluation {
  const rules = orderedRules(policies);
  const trace = rules.map(({ rule, policy }, index): TraceEntry => ({ ruleId: rule.id, policyId: policy.id, policyVersion: policy.version, stage: rule.stage, applies: results[index].applies, outcome: results[index].outcome }));
  const failed = trace.filter((item) => item.outcome !== null && item.outcome !== 'SATISFIED');
  // Contradictory approval rules withhold the plan too: nobody could ever approve it.
  const withheldBy = failed.filter((item) => item.stage === 'eligibility' || item.outcome === 'CONFLICT').map((item) => item.ruleId);
  const outstanding = failed.filter((item) => item.stage === 'authorization').map((item) => item.ruleId);
  const eligible = !problems.length && !withheldBy.length;
  const approvalsRequired = Math.max(1, ...rules.filter(({ rule }, index) => rule.stage === 'authorization' && trace[index].applies !== false).flatMap(({ rule }) => comparisons(rule.require))
    .flatMap((item) => item.fact === 'approvalsRecorded' && (item.op === 'gte' || item.op === 'eq') ? [Math.ceil(item.value as number)] : []));
  return {
    outcome: problems.length ? 'UNKNOWN' : worst(trace.filter((item) => item.stage === 'eligibility' || item.outcome === 'CONFLICT').map((item) => item.outcome)),
    eligibility: eligible ? 'ELIGIBLE' : 'WITHHELD', withheldBy,
    authorization: { state: eligible && !outstanding.length ? 'APPROVALS_RECORDED' : 'NOT_AUTHORIZED', approvalsRequired, outstanding }, trace,
  };
}

/* ---------- Contradictions between rules ---------- */

type Comparison = Extract<Condition, { fact: FactName }>;
function comparisons(condition: Condition): Comparison[] {
  return condition.op === 'not' ? comparisons(condition.of) : condition.op === 'all' || condition.op === 'any' ? condition.of.flatMap(comparisons) : [condition];
}
const holds = (condition: Condition, values: Map<FactName, number | boolean>): boolean => condition.op === 'not' ? !holds(condition.of, values)
  : condition.op === 'all' ? condition.of.every((item) => holds(item, values)) : condition.op === 'any' ? condition.of.some((item) => holds(item, values)) : compare(condition, values.get(condition.fact)!);

/**
 * Values that stand for all values of one fact. Limits cut the number line into
 * pieces, and no comparison changes inside a piece. So each limit and one value
 * from each piece cover every case.
 */
function samples(fact: FactName, limits: number[]): Array<number | boolean> {
  const { kind, whole } = specOf(fact); if (kind === 'flag') return [false, true];
  const top = kind === 'share' ? 1 : Math.max(0, ...limits) + 2;
  const inside = limits.filter((value) => value >= 0 && value <= top);
  if (whole) return [...new Set([0, ...inside.flatMap((value) => [Math.floor(value) - 1, Math.floor(value), Math.ceil(value), Math.ceil(value) + 1])])].filter((value) => value >= 0).sort((a, b) => a - b);
  const points = [...new Set([0, ...inside, top])].sort((a, b) => a - b);
  return points.flatMap((value, index) => index ? [(points[index - 1] + value) / 2, value] : [value]);
}

export function findConflicts(rules: Rule[]): ConflictReport {
  const conflicts: Conflict[] = []; const undecided: ConflictReport['undecided'] = []; let steps: number = LIMITS.steps;
  /** Can all of these hold at once? Null when the bound was reached first. */
  const possible = (conditions: Condition[]): boolean | null => {
    const limits = new Map<FactName, number[]>();
    for (const item of conditions.flatMap(comparisons)) limits.set(item.fact, [...limits.get(item.fact) ?? [], ...(typeof item.value === 'number' ? [item.value] : [])]);
    const axes = [...limits].map(([fact, values]) => [fact, samples(fact, values)] as const);
    const cases = axes.reduce((product, [, values]) => product * values.length, 1);
    if (cases > LIMITS.cases) return null;
    const values = new Map<FactName, number | boolean>();
    for (let index = 0; index < cases; index++) {
      if ((steps -= conditions.length) < 0) return null;
      let rest = index; for (const [fact, options] of axes) { values.set(fact, options[rest % options.length]); rest = Math.floor(rest / options.length); }
      if (conditions.every((item) => holds(item, values))) return true;
    }
    return false;
  };
  const when = (rule: Rule) => rule.when ? [rule.when] : [];
  const factsOf = (rule: Rule) => new Set([...when(rule), rule.require].flatMap(comparisons).map((item) => item.fact));
  const unsure = (group: Rule[]) => undecided.push({ ruleIds: group.map((rule) => rule.id), reason: 'These rules have too many cases to check within the limit.' });
  const add = (kind: Conflict['kind'], group: Rule[], explanation: string) => conflicts.push({ kind, ruleIds: group.map((rule) => rule.id), explanation });

  // A rule that nothing can satisfy.
  const sound = rules.filter((rule) => {
    const alone = possible([...when(rule), rule.require]); if (alone) return true;
    if (alone === null) { unsure([rule]); return false; }
    const reachable = possible(when(rule));
    if (reachable === null) unsure([rule]); else if (reachable) add('impossible-requirement', [rule], `No value can satisfy “${rule.title}”: it requires ${describeCondition(rule.require)}.`);
    return false;
  });
  // Two rules that can each be met, but never both where both apply.
  const paired = new Set<string>();
  sound.forEach((a, index) => {
    for (const b of sound.slice(index + 1)) {
      const shared = factsOf(b); if (![...factsOf(a)].some((fact) => shared.has(fact))) continue;
      const both = [...when(a), ...when(b)]; const joint = possible([...both, a.require, b.require]); if (joint) continue;
      const alone = joint === null ? [null] : [possible([...both, a.require]), possible([...both, b.require])];
      // False here means that meeting one rule keeps the other from applying.
      if (alone.includes(false)) continue;
      if (alone.includes(null)) { unsure([a, b]); continue; }
      const simple = [a.require, b.require].every((item) => 'fact' in item && typeof item.value === 'number');
      add(simple ? 'incompatible-thresholds' : 'contradictory-rules', [a, b], `“${a.title}” requires ${describeCondition(a.require)}. “${b.title}” requires ${describeCondition(b.require)}. Both cannot hold${both.length ? ' where both rules apply' : ''}.`);
      paired.add(a.id).add(b.id);
    }
  });
  // Larger groups. Rules without a common fact cannot contradict each other.
  const left = new Set(sound.filter((rule) => !paired.has(rule.id)));
  while (left.size) {
    const [start] = left; left.delete(start); const group = [start]; const known = factsOf(start);
    for (let grown = true; grown;) { grown = false; for (const rule of left) if ([...factsOf(rule)].some((fact) => known.has(fact))) { left.delete(rule); group.push(rule); factsOf(rule).forEach((fact) => known.add(fact)); grown = true; } }
    if (group.length < 3) continue;
    const met = (items: Rule[]) => possible(items.map((rule): Condition => rule.when ? { op: 'any', of: [{ op: 'not', of: rule.when }, rule.require] } : rule.require));
    const together = met(group); if (together) continue;
    if (together === null) { unsure(group); continue; }
    // Drop every rule that the contradiction does not need.
    let core = group; for (const rule of group) { const fewer = core.filter((item) => item !== rule); if (met(fewer) === false) core = fewer; }
    core = rules.filter((rule) => core.includes(rule));
    add('contradictory-rules', core, `No plan can satisfy these rules together: ${core.map((rule) => `“${rule.title}”`).join(', ')}.`);
  }
  return { conflicts, undecided };
}

/* ---------- Words for people ---------- */

const trim = (value: number) => String(Number(value.toFixed(4)));
export function formatValue(fact: FactName, value: number | boolean): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const { kind } = specOf(fact);
  return kind === 'share' ? percentText(value) : kind === 'hours' ? `${trim(value)} ${value === 1 ? 'hour' : 'hours'}` : kind === 'days' ? `${trim(value)} ${value === 1 ? 'day' : 'days'}` : trim(value);
}
const WORDS = { gte: 'at least', lte: 'at most', gt: 'more than', lt: 'less than', eq: 'exactly' };
export function describeCondition(condition: Condition): string {
  if (condition.op === 'not') return `not (${describeCondition(condition.of)})`;
  if (condition.op === 'all' || condition.op === 'any') return condition.of.map((item) => 'fact' in item ? describeCondition(item) : `(${describeCondition(item)})`).join(condition.op === 'all' ? ' and ' : ' or ');
  // No fact is below zero, so this comparison only asks for a known value.
  if (condition.op === 'gte' && condition.value === 0) return `${FACTS[condition.fact].label}: any known value`;
  return `${FACTS[condition.fact].label}: ${typeof condition.value === 'boolean' ? '' : `${WORDS[condition.op]} `}${formatValue(condition.fact, condition.value)}`;
}
export function describeFact(facts: Facts, fact: FactName, named = true): string {
  const observed = readFact(facts, fact);
  return `${named ? `${FACTS[fact].label}: ` : ''}${observed.state === 'missing' ? 'no evidence' : observed.state === 'conflicting' ? `sources disagree (${observed.values.map((value) => formatValue(fact, value)).join(' and ')})` : formatValue(fact, observed.value)}`;
}

export type TraceRow = TraceEntry & { title: string; expected: string; observed: string; reason: string };
/** Write out one trace. Each text follows from the saved rules and facts alone. */
export function explainTrace({ policies, report }: Pick<RulesInForce, 'policies' | 'report'>, facts: Facts, trace: TraceEntry[]): TraceRow[] {
  const rules = new Map(orderedRules(policies).map(({ rule }) => [rule.id, rule]));
  return trace.flatMap((entry) => {
    const rule = rules.get(entry.ruleId); if (!rule) return [];
    const named = [...new Set([...(entry.applies === true || !rule.when ? [] : comparisons(rule.when).map((item) => item.fact)), ...comparisons(rule.require).map((item) => item.fact), ...rule.evidence])];
    const clash = report.conflicts.find((item) => item.ruleIds.includes(rule.id));
    const reason = entry.applies === false ? 'This rule does not apply to this plan.' : entry.outcome === 'SATISFIED' ? 'The evidence meets this rule.' : entry.outcome === 'VIOLATED' ? rule.failure
      : entry.outcome === 'UNKNOWN' ? 'The evidence this rule needs is missing, so it does not count as met.' : clash?.explanation ?? 'Two sources disagree about this evidence, so the rule cannot be settled.';
    return [{ ...entry, title: rule.title, expected: describeCondition(rule.require), observed: named.map((fact) => describeFact(facts, fact, named.length > 1)).join('; '), reason }];
  });
}

/**
 * The chosen plan, or null when the policy withholds it. Results saved before this
 * check existed have no review and keep their own recommendation.
 */
export function permitted(id: string | null, review: { plans: Array<{ id: string; eligibility: string }> } | null | undefined): string | null {
  return id === null || !review || review.plans.some((plan) => plan.id === id && plan.eligibility === 'ELIGIBLE') ? id : null;
}

type ReviewedPlan = Pick<Evaluation, 'eligibility' | 'withheldBy' | 'trace' | 'authorization'> & { id: string; facts: Facts };
type Reviewed = RulesInForce & { plans: ReviewedPlan[] };
/** Why the policy withholds this plan, in order of precedence. Empty means it does not. */
export function withheldReasons(review: Reviewed, id: string): string[] {
  const plan = review.plans.find((item) => item.id === id);
  if (!plan) return ['This plan was not checked against the policy.'];
  if (review.problems.length) return ['A policy could not be read, so every plan is withheld.'];
  return [...new Set(explainTrace(review, plan.facts, plan.trace).filter((row) => plan.withheldBy.includes(row.ruleId)).map((row) => row.reason))];
}
/** `measure` is the engine's own figure as text, such as "a chance of 86.7%". */
export type NamedPlan = { id: string; label: string; measure: string } | null;
/** The whole check in sentences. The dashboard and Rovo show the same ones. */
export function summarizeReview(review: Reviewed, heldBack: NamedPlan, chosen: NamedPlan): { coverage: string; conflicts: string; heldBack: string | null; chosen: string | null } {
  const tested = review.plans.filter((plan) => plan.id !== 'baseline'); const passed = tested.filter((plan) => plan.eligibility === 'ELIGIBLE').length;
  const { conflicts, undecided } = review.report; const approvals = review.plans.find((plan) => plan.id === chosen?.id)?.authorization.approvalsRequired ?? 1;
  const rules = orderedRules(review.policies).filter(({ rule }) => rule.stage === 'eligibility').length;
  return {
    coverage: `${passed} of ${tested.length} tested ${tested.length === 1 ? 'plan' : 'plans'} may be put forward under ${rules} policy rules.`,
    conflicts: review.problems.length ? 'A policy could not be read, so every plan is withheld.' : conflicts.length ? `${conflicts.length} ${conflicts.length === 1 ? 'contradiction' : 'contradictions'} between rules: ${conflicts.map((item) => item.explanation).join(' ')}`
      : undecided.length ? 'Some rules were too complex to compare with each other. Every plan was still checked against each rule.' : 'No policy rule contradicts another.',
    heldBack: heldBack && `Withheld: “${heldBack.label}”, with ${heldBack.measure}. ${withheldReasons(review, heldBack.id).join(' ')}`,
    chosen: chosen && permitted(chosen.id, review) ? `Eligible for review: “${chosen.label}”, with ${chosen.measure}. ${approvals === 1 ? 'One person' : `${approvals === 2 ? 'Two' : approvals} people`} other than the proposer must approve it.` : null,
  };
}

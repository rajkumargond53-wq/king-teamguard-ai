/**
 * KDPL, the KING Decision Policy Language, version 1.0.
 *
 * A policy author writes rules as text. This file turns the text into the plain policy
 * data of symbolic.ts in four steps: tokens, syntax tree, checks, compilation. The
 * symbolic core then evaluates the result like any other policy.
 *
 * Grammar, where a name in quotes is written as it stands:
 *
 *   document   = "kdpl" "1.0" policy ;
 *   policy     = "policy" id "version" semver title "{" rule { rule } "}" ;
 *   rule       = ( "rule" | "approval" ) id title "{" [ "priority" number ] [ "when" condition ]
 *                "require" condition "otherwise" text "}" ;
 *   condition  = both { "or" both } ;
 *   both       = part { "and" part } ;
 *   part       = "not" part | "(" condition ")" | comparison ;
 *   comparison = fact ( ">=" | "<=" | ">" | "<" | "=" ) number [ "%" | "hours" | "days" ]
 *              | fact "is" ( "yes" | "no" ) ;
 *   title, text = one line between double quotes. A comment runs from "#" to the line end.
 *
 * The language has no variables, functions, loops, imports or input. No text is run as
 * code. A rule can add a requirement, and there is no way to write the removal of one.
 */
import { shareFromPercent } from './interpretation.js';
import { FACTS, LIMITS, MANDATORY_POLICY, orderedRules, POLICY_SCHEMA, type Condition, type FactName, type Policy, type Rule } from './symbolic.js';

export const KDPL_VERSION = '1.0';
/** Characters of source, rules per policy, nested brackets, and problems reported at once. */
export const KDPL_LIMITS = { source: 16_000, rules: 32, nesting: 16, diagnostics: 20, decimals: 4 };

type Unit = '%' | 'hours' | 'days' | '' | 'flag';
/** The name of each fact in the language. These names are part of the language version. */
export const VOCABULARY: Record<string, FactName> = {
  'chance.plan': 'chanceOnPlanDate', 'chance.original': 'chanceOnOriginalDate', 'deadline.move': 'deadlineMoveDays', 'overlap.unconfirmed': 'unconfirmedOverlaps',
  'changes.count': 'changeCount', 'capacity.extra': 'overtimeDays', 'cost.total': 'cost', 'scope.authorized': 'scopeAuthorized', 'scope.mandatory-kept': 'mandatoryScopeKept',
  'model.feasible': 'withinEngineLimits', 'evidence.complete': 'evidenceComplete', 'evidence.live': 'evidenceIsLive', 'evidence.age': 'evidenceAgeHours',
  'receipt.verified': 'receiptVerified', 'approvals.recorded': 'approvalsRecorded', 'approvals.by-proposer': 'proposerApproved',
};
const NAME_OF = Object.fromEntries(Object.entries(VOCABULARY).map(([name, fact]) => [fact, name])) as Record<FactName, string>;
const APPROVAL_FACTS = new Set<FactName>(['approvalsRecorded', 'proposerApproved']);
const specOf = (fact: FactName): { label: string; kind: string; whole?: boolean } => FACTS[fact];
export const unitOf = (fact: FactName): Unit => ({ share: '%', hours: 'hours', days: 'days', flag: 'flag' } as Record<string, Unit>)[specOf(fact).kind] ?? '';

/* ---------- Diagnostics ---------- */

export type Diagnostic = { code: string; message: string; /** Both start at 1. */ line: number; column: number; start: number; end: number };
type Span = { start: number; end: number };
class Problem extends Error { constructor(readonly code: string, readonly span: Span, message: string) { super(message); } }

/* ---------- Tokens ---------- */

export type Token = Span & { kind: 'word' | 'number' | 'string' | 'symbol' | 'comment'; text: string };
// Characters that hide or reorder text could make a policy read differently from what it does.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffd]/;
/** Every step takes at least one character, so the work grows with the length only. */
export function tokenize(source: string): { tokens: Token[]; problems: Problem[] } {
  const tokens: Token[] = []; const problems: Problem[] = []; let at = 0;
  const take = (pattern: RegExp) => { pattern.lastIndex = at; return pattern.exec(source)?.[0] ?? null; };
  const push = (kind: Token['kind'], text: string) => { tokens.push({ kind, text, start: at, end: at + text.length }); at += text.length; };
  const hidden = (text: string) => { const found = HIDDEN.exec(text); if (found) problems.push(new Problem('KDPL103', { start: at + found.index, end: at + found.index + 1 }, 'This text holds a hidden or control character. Remove it.')); };
  while (at < source.length) {
    const space = take(/[ \t\r\n]+/y); if (space) { at += space.length; continue; }
    const comment = take(/#[^\n]*/y); if (comment) { hidden(comment.replace(/\r$/, '')); push('comment', comment); continue; }
    const quoted = take(/"(?:[^"\\\n]|\\["\\])*"/y); if (quoted) { hidden(quoted); push('string', quoted); continue; }
    const word = take(/[A-Za-z][A-Za-z0-9._-]*/y); if (word) { push('word', word); continue; }
    const number = take(/\d[\d.]*/y); if (number) { push('number', number); continue; }
    const symbol = take(/>=|<=|[<>=%(){}]/y); if (symbol) { push('symbol', symbol); continue; }
    if (source[at] === '"') {
      const rest = take(/"[^\n]*/y)!; problems.push(new Problem('KDPL102', { start: at, end: at + rest.length }, 'This text needs a closing quotation mark on the same line. Inside it, write \\" for a quotation mark and \\\\ for a backslash.')); at += rest.length; continue;
    }
    const symbolText = String.fromCodePoint(source.codePointAt(at)!);
    problems.push(new Problem('KDPL101', { start: at, end: at + symbolText.length }, HIDDEN.test(symbolText) ? 'There is a hidden or control character here. Remove it.' : symbolText === '-' ? 'Numbers cannot be negative in this language.' : `“${symbolText}” is not part of the language.`));
    at += symbolText.length;
  }
  return { tokens, problems };
}

/* ---------- Syntax tree ---------- */

export type Comparison = Span & { type: 'compare'; fact: string; factSpan: Span; op: 'gte' | 'lte' | 'gt' | 'lt' | 'eq'; value: number | boolean; unit: Unit; valueSpan: Span };
export type Expression = Comparison | Span & { type: 'all' | 'any'; of: Expression[] } | Span & { type: 'not'; of: Expression };
export type Named = Span & { text: string };
export type RuleNode = Span & { kind: 'rule' | 'approval'; id: Named; title: Named; priority: (Span & { value: number }) | null; when: Expression | null; require: Expression; otherwise: Named };
export type PolicyNode = Span & { language: typeof KDPL_VERSION; id: Named; version: Named; title: Named; rules: RuleNode[] };

const OPERATORS: Record<string, Comparison['op']> = { '>=': 'gte', '<=': 'lte', '>': 'gt', '<': 'lt', '=': 'eq' };
const SYMBOL_OF = { gte: '>=', lte: '<=', gt: '>', lt: '<', eq: '=' };
// Words people try when they want a policy to take something away, or to act.
const REMOVALS = new Set(['allow', 'approve', 'authorize', 'bypass', 'delete', 'disable', 'except', 'execute', 'exempt', 'grant', 'ignore', 'override', 'permit', 'remove', 'run', 'skip', 'waive']);

class Parser {
  private at = 0;
  readonly problems: Problem[] = [];
  constructor(private readonly tokens: Token[], private readonly length: number) {}

  private get next(): Token | undefined { return this.tokens[this.at]; }
  private get span(): Span { return this.next ?? { start: this.length, end: this.length }; }
  private get shown() { return this.next ? `“${this.next.text.length > 40 ? `${this.next.text.slice(0, 40)}…` : this.next.text}”` : 'the end of the text'; }
  private is(text: string) { return this.next?.text === text && this.next.kind !== 'string'; }
  private wrong(expected: string): never {
    const { next } = this;
    if (next?.kind === 'word' && REMOVALS.has(next.text.toLowerCase())) throw new Problem('KDPL401', next, `“${next.text}” is not an operation of this language. A policy can only add requirements. It cannot switch off a built-in rule, approve a plan or carry one out.`);
    throw new Problem('KDPL201', this.span, `Expected ${expected}, but found ${this.shown}.`);
  }
  private take(text: string): Token { if (!this.is(text)) this.wrong(`“${text}”`); return this.tokens[this.at++]; }
  private kind(kind: Token['kind'], expected: string): Token { if (this.next?.kind !== kind) this.wrong(expected); return this.tokens[this.at++]; }
  private text(expected: string): Named { const token = this.kind('string', expected); return { start: token.start, end: token.end, text: token.text.slice(1, -1).replace(/\\(["\\])/g, '$1') }; }
  private name(expected: string): Named { const { start, end, text } = this.kind('word', expected); return { start, end, text }; }

  document(): PolicyNode | null {
    try {
      const { start } = this.take('kdpl');
      const version = this.kind('number', `the language version ${KDPL_VERSION}`);
      if (version.text !== KDPL_VERSION) throw new Problem('KDPL203', version, `Language version ${version.text} is not supported. This app reads version ${KDPL_VERSION}.`);
      this.take('policy'); const id = this.name('a policy identifier, such as release.guardrails');
      this.take('version'); const { start: from, end: to, text } = this.kind('number', 'a policy version, such as 1.0.0');
      const title = this.text('a policy title in quotation marks'); this.take('{');
      const rules: RuleNode[] = [];
      do { const rule = this.recover(); if (rule) rules.push(rule); } while (this.next && !this.is('}'));
      // After a broken rule the rest is read only to find further problems.
      if (!this.problems.length) { this.take('}'); if (this.next) throw new Problem('KDPL204', this.next, `The policy has ended, so ${this.shown} does not belong here. A text holds one policy.`); }
      return this.problems.length ? null : { start, end: this.length, language: KDPL_VERSION, id, version: { start: from, end: to, text }, title, rules };
    } catch (error) { if (!(error instanceof Problem)) throw error; this.problems.push(error); return null; }
  }
  /** One broken rule should not hide the problems in the next. Always moves forward. */
  private recover(): RuleNode | null {
    const from = this.at;
    try { return this.rule(); } catch (error) {
      if (!(error instanceof Problem)) throw error;
      this.problems.push(error); this.at = Math.max(this.at, from + 1);
      while (this.next && !((this.is('rule') || this.is('approval')) && this.tokens[this.at + 1]?.kind === 'word')) this.at += 1;
      return null;
    }
  }
  private rule(): RuleNode {
    if (!this.is('rule') && !this.is('approval')) this.wrong('“rule” or “approval”');
    const head = this.tokens[this.at++]; const id = this.name('a rule identifier, such as enough-chance'); const title = this.text('a rule title in quotation marks'); this.take('{');
    let priority: RuleNode['priority'] = null;
    if (this.is('priority')) { this.at += 1; const token = this.kind('number', 'a whole number from 0 to 999'); priority = { start: token.start, end: token.end, value: /^\d{1,3}$/.test(token.text) ? Number(token.text) : NaN }; }
    let when: Expression | null = null; if (this.is('when')) { this.at += 1; when = this.condition(0); }
    this.take('require'); const require = this.condition(0);
    this.take('otherwise'); const otherwise = this.text('one sentence in quotation marks');
    return { start: head.start, end: this.take('}').end, kind: head.text as RuleNode['kind'], id, title, priority, when, require, otherwise };
  }
  private condition(depth: number): Expression { return this.group('or', 'any', () => this.group('and', 'all', () => this.part(depth))); }
  private group(word: string, type: 'all' | 'any', part: () => Expression): Expression {
    const of = [part()]; while (this.is(word)) { this.at += 1; of.push(part()); }
    if (of.length === 1) return of[0];
    // (a and b) and c means the same as a and b and c, so both give one tree.
    return { type, start: of[0].start, end: of.at(-1)!.end, of: of.flatMap((item) => item.type === type ? item.of : [item]) };
  }
  private part(depth: number): Expression {
    if (depth >= KDPL_LIMITS.nesting) throw new Problem('KDPL202', this.span, `A condition may hold ${KDPL_LIMITS.nesting} levels of brackets and “not”.`);
    if (this.is('not')) { const { start } = this.tokens[this.at++]; const of = this.part(depth + 1); return { type: 'not', start, end: of.end, of }; }
    if (this.is('(')) { this.at += 1; const inner = this.condition(depth + 1); this.take(')'); return inner; }
    const token = this.name('a fact, such as chance.plan'); const factSpan = { start: token.start, end: token.end };
    if (['and', 'or', 'is', 'require', 'otherwise', 'when', 'rule', 'approval', 'priority'].includes(token.text)) { this.at -= 1; this.wrong('a fact, such as chance.plan'); }
    if (this.is('is')) {
      this.at += 1; if (!this.is('yes') && !this.is('no')) this.wrong('“yes” or “no”');
      const answer = this.tokens[this.at++]; return { type: 'compare', start: token.start, end: answer.end, fact: token.text, factSpan, op: 'eq', value: answer.text === 'yes', unit: 'flag', valueSpan: { start: answer.start, end: answer.end } };
    }
    const op = this.next?.kind === 'symbol' ? OPERATORS[this.next.text] : undefined; if (!op) this.wrong('“>=”, “<=”, “>”, “<”, “=” or “is”');
    const sign = this.tokens[this.at++]; const after = this.next;
    // “=>” and “==” come from other languages. Both signs are one mistake.
    if (sign.text === '=' && after?.kind === 'symbol' && after.start === sign.end && /^[<>=]$/.test(after.text)) throw new Problem('KDPL205', { start: sign.start, end: after.end }, `“=${after.text}” is not a comparison of this language. Write “${after.text === '=' ? '=' : `${after.text}=`}”.`);
    const number = this.kind('number', 'a number');
    if (!new RegExp(`^\\d{1,10}(?:\\.\\d{1,${KDPL_LIMITS.decimals}})?$`).test(number.text)) throw new Problem('KDPL104', number, `A number has at most 10 digits, then at most ${KDPL_LIMITS.decimals} decimals after a point.`);
    let unit: Unit = ''; let { end } = number;
    if (this.is('%')) { unit = '%'; end = this.tokens[this.at++].end; }
    else if (this.is('hours') || this.is('hour')) { unit = 'hours'; end = this.tokens[this.at++].end; }
    else if (this.is('days') || this.is('day')) { unit = 'days'; end = this.tokens[this.at++].end; }
    return { type: 'compare', start: token.start, end, fact: token.text, factSpan, op, value: Number(number.text), unit, valueSpan: { start: number.start, end } };
  }
}

/* ---------- Checks on meaning ---------- */

const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$/;
const parts = (item: Expression): Comparison[] => item.type === 'compare' ? [item] : item.type === 'not' ? parts(item.of) : item.of.flatMap(parts);
/** How many edits turn one name into another. Both names are short. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, above, j) => { next.push(j ? Math.min(above + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])) : i); return next; }, []);
  return row[b.length];
}
function closest(name: string): string {
  const [best] = Object.keys(VOCABULARY).map((item) => [item, distance(name.slice(0, 40).toLowerCase(), item)] as const).sort((a, b) => a[1] - b[1]);
  return best[1] <= 4 ? ` Did you mean ${best[0]}?` : ` The facts are ${Object.keys(VOCABULARY).join(', ')}.`;
}
/** The smallest or largest value that meets a limit. For whole numbers, "> 0" is "at least 1". */
const bound = (op: string, value: number, whole: boolean): number => whole ? op === 'gt' ? Math.floor(value) + 1 : op === 'gte' ? Math.ceil(value) : op === 'lt' ? Math.ceil(value) - 1 : Math.floor(value) : value;
const BUILT_IN = orderedRules([MANDATORY_POLICY]).flatMap(({ rule }) => 'fact' in rule.require && typeof rule.require.value === 'number' && !(rule.require.op === 'gte' && rule.require.value === 0) ? [{ title: rule.title, fact: rule.require.fact, op: rule.require.op, value: rule.require.value }] : []);

function check(policy: PolicyNode): Problem[] {
  const problems: Problem[] = []; const add = (code: string, span: Span, message: string) => problems.push(new Problem(code, span, message));
  const identifier = (name: Named, what: string) => {
    if (/^(?:king|limits)(?:[.-]|$)/.test(name.text.toLowerCase())) add('KDPL402', name, `Names that start with “king” or “limits” belong to the rules that ship with TeamGuard. This ${what} cannot replace or change one of them.`);
    else if (!ID.test(name.text) || name.text.length > 80) add('KDPL308', name, `A ${what} uses small letters, digits, points and hyphens, such as release.guardrails, with at most 80 characters.`);
  };
  const line = (item: Named) => { if (!item.text.trim() || item.text.length > LIMITS.text) add('KDPL310', item, `A text needs 1 to ${LIMITS.text} characters.`); };
  identifier(policy.id, 'policy identifier'); line(policy.title);
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(policy.version.text)) add('KDPL311', policy.version, 'A policy version has three numbers, such as 1.0.0.');
  if (policy.rules.length > KDPL_LIMITS.rules) add('KDPL307', policy.rules[KDPL_LIMITS.rules], `A policy may hold ${KDPL_LIMITS.rules} rules.`);
  const seen = new Set<string>();

  for (const rule of policy.rules) {
    identifier(rule.id, 'rule identifier'); line(rule.title); line(rule.otherwise);
    if (seen.has(rule.id.text)) add('KDPL306', rule.id, `Two rules share the identifier ${rule.id.text}.`); seen.add(rule.id.text);
    if (rule.priority && !Number.isInteger(rule.priority.value)) add('KDPL303', rule.priority, 'A priority is a whole number from 0 to 999.');
    const size = { nodes: 0 };
    const measure = (item: Expression, depth: number): void => {
      size.nodes += 1; if (depth > LIMITS.depth) throw new Problem('KDPL307', item, `A condition may have ${LIMITS.depth} levels. Split it into several rules.`);
      if (size.nodes > LIMITS.nodes) throw new Problem('KDPL307', item, `The conditions of one rule may have ${LIMITS.nodes} parts. Split them into several rules.`);
      if (item.type === 'compare') return;
      if (item.type !== 'not' && item.of.length > LIMITS.children) throw new Problem('KDPL307', item, `At most ${LIMITS.children} conditions can be joined by one “and” or “or”.`);
      for (const part of item.type === 'not' ? [item.of] : item.of) measure(part, depth + 1);
    };
    try { for (const item of [rule.when, rule.require]) if (item) measure(item, 1); } catch (error) { if (!(error instanceof Problem)) throw error; problems.push(error); }

    for (const [clause, item] of [['when', rule.when], ['require', rule.require]] as const) for (const part of item ? parts(item) : []) {
      if (!Object.hasOwn(VOCABULARY, part.fact)) { add('KDPL301', part.factSpan, `“${part.fact}” is not a fact of this language.${closest(part.fact)}`); continue; }
      const fact = VOCABULARY[part.fact]; const unit = unitOf(fact); const { whole, label } = specOf(fact);
      if (unit === 'flag' ? part.unit !== 'flag' : part.unit !== unit) {
        add('KDPL302', part.valueSpan, unit === 'flag' ? `${part.fact} is answered with yes or no, so write “${part.fact} is yes”.` : part.unit === 'flag' ? `${part.fact} is a number, so compare it with a limit.` : unit === '' ? `${part.fact} has no unit, so write the number alone.` : `${part.fact} needs its unit, such as “${unit === '%' ? '80%' : `5 ${unit}`}”.`); continue;
      }
      if (typeof part.value === 'number') {
        if (unit === '%' && part.value > 100) add('KDPL303', part.valueSpan, 'A chance lies between 0% and 100%.');
        else if (part.value > LIMITS.magnitude) add('KDPL303', part.valueSpan, `A number may not exceed ${LIMITS.magnitude}.`);
        if (whole && !Number.isInteger(part.value)) add('KDPL304', part.valueSpan, `${label[0].toUpperCase()}${label.slice(1)}: only whole numbers are possible.`);
      }
      // Eligibility and approval are separate questions. A rule may ask one of them.
      const approval = APPROVAL_FACTS.has(fact);
      if (approval && (rule.kind === 'rule' || clause === 'when')) add('KDPL309', part.factSpan, rule.kind === 'rule' ? `${part.fact} belongs in an “approval” block. A “rule” decides whether a plan may be put forward, before anyone approves it.` : `${part.fact} can be required, but it cannot decide when a rule applies.`);
      if (!approval && rule.kind === 'approval' && clause === 'require') add('KDPL309', part.factSpan, `An “approval” block requires approvals. Put ${part.fact} in a “rule”, or after “when”.`);
    }
    // The core adds built-in rules to every policy, so a looser limit could never take
    // effect. Saying so is better than letting the author believe that it did.
    const main = rule.require;
    if (main.type === 'compare' && typeof main.value === 'number' && Object.hasOwn(VOCABULARY, main.fact)) {
      const fact = VOCABULARY[main.fact]; const { whole = false } = specOf(fact);
      const fixed = BUILT_IN.find((item) => item.fact === fact && item.op[0] === main.op[0] && (item.op[0] === 'g' ? bound(main.op, main.value as number, whole) < item.value : bound(main.op, main.value as number, whole) > item.value));
      if (fixed) add('KDPL403', main, `This is looser than the built-in rule “${fixed.title}”, which requires ${NAME_OF[fact]} ${SYMBOL_OF[fixed.op]} ${fixed.value}. A policy can be stricter than a built-in rule, never looser.`);
    }
  }
  return problems;
}

/* ---------- Compilation ---------- */

const DEFAULT_PRIORITY = 100;
const ordered = (policy: PolicyNode) => [...policy.rules].sort((a, b) => (b.priority?.value ?? DEFAULT_PRIORITY) - (a.priority?.value ?? DEFAULT_PRIORITY) || (a.id.text < b.id.text ? -1 : 1));
function condition(item: Expression): Condition {
  if (item.type === 'not') return { op: 'not', of: condition(item.of) };
  if (item.type !== 'compare') return { op: item.type, of: item.of.map(condition) };
  return { op: item.op, fact: VOCABULARY[item.fact], value: item.unit === '%' ? shareFromPercent(item.value as number) : item.value } as Condition;
}
function compile(policy: PolicyNode): Policy {
  return {
    schemaVersion: POLICY_SCHEMA, id: policy.id.text, version: policy.version.text,
    provenance: { source: 'organization', description: 'Draft written in KDPL. It is evaluated on request and is not in force.' },
    rules: ordered(policy).map((rule): Rule => ({
      id: rule.id.text, title: rule.title.text, stage: rule.kind === 'rule' ? 'eligibility' : 'authorization', priority: rule.priority?.value ?? DEFAULT_PRIORITY,
      ...(rule.when ? { when: condition(rule.when) } : {}), require: condition(rule.require),
      // Strict on purpose: each fact that a requirement names must be known.
      evidence: [...new Set(parts(rule.require).map((part) => VOCABULARY[part.fact]))].sort(), failure: rule.otherwise.text,
    })),
  };
}

const quote = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`;
function write(item: Expression): string {
  if (item.type === 'compare') return typeof item.value === 'boolean' ? `${item.fact} is ${item.value ? 'yes' : 'no'}` : `${item.fact} ${SYMBOL_OF[item.op]} ${item.value}${item.unit === '%' ? '%' : item.unit && item.unit !== 'flag' ? ` ${item.unit}` : ''}`;
  if (item.type === 'not') return `not ${item.of.type === 'not' ? write(item.of) : `(${write(item.of)})`}`;
  return item.of.map((part) => part.type === 'all' || part.type === 'any' ? `(${write(part)})` : write(part)).join(item.type === 'all' ? ' and ' : ' or ');
}
/**
 * One fixed spelling for one meaning. Comments, spacing, spare brackets and the order of
 * the rules disappear. The digest of this text therefore names the meaning of a policy.
 */
function canonicalText(policy: PolicyNode): string {
  return [`kdpl ${policy.language}`, '', `policy ${policy.id.text} version ${policy.version.text} ${quote(policy.title.text)} {`,
    ...ordered(policy).flatMap((rule) => [`  ${rule.kind} ${rule.id.text} ${quote(rule.title.text)} {`, `    priority ${rule.priority?.value ?? DEFAULT_PRIORITY}`, ...(rule.when ? [`    when ${write(rule.when)}`] : []), `    require ${write(rule.require)}`, `    otherwise ${quote(rule.otherwise.text)}`, '  }']), '}', ''].join('\n');
}
/** SHA-256 of the canonical text. Anyone can repeat it on the exported file. */
export async function digestOf(canonical: string): Promise<string> {
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/* ---------- The whole way from text to policy ---------- */

/** Either every field is there and the policy is sound, or there is at least one problem. */
export type Compiled = { ok: true; tree: PolicyNode; policy: Policy; canonical: string; diagnostics: [] } | { ok: false; tree: PolicyNode | null; policy: null; canonical: null; diagnostics: Diagnostic[] };

export function compileKdpl(source: unknown): Compiled {
  const refuse = (problems: Problem[], text: string, tree: PolicyNode | null = null): Compiled => {
    const starts = [0]; for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
    const place = ({ code, message, span: { start, end } }: Problem): Diagnostic => { let line = starts.length; while (starts[line - 1] > start) line -= 1; return { code, message, line, column: start - starts[line - 1] + 1, start, end }; };
    return { ok: false, tree, policy: null, canonical: null, diagnostics: [...problems].sort((a, b) => a.span.start - b.span.start).slice(0, KDPL_LIMITS.diagnostics).map(place) };
  };
  if (typeof source !== 'string') return refuse([new Problem('KDPL105', { start: 0, end: 0 }, 'A policy is written as text.')], '');
  // Checked first, so an oversized text costs nothing.
  if (source.length > KDPL_LIMITS.source) return refuse([new Problem('KDPL105', { start: 0, end: 0 }, `A policy may have ${KDPL_LIMITS.source} characters. This one has ${source.length}.`)], '');
  const { tokens, problems } = tokenize(source); if (problems.length) return refuse(problems, source);
  const parser = new Parser(tokens.filter((token) => token.kind !== 'comment'), source.length); const tree = parser.document();
  if (!tree) return refuse(parser.problems, source);
  const meaning = check(tree); if (meaning.length) return refuse(meaning, source, tree);
  const canonical = canonicalText(tree);
  if (canonical.length > KDPL_LIMITS.source) return refuse([new Problem('KDPL105', tree.id, `Written out in full, this policy passes ${KDPL_LIMITS.source} characters. Split it.`)], source, tree);
  return { ok: true, tree, policy: compile(tree), canonical, diagnostics: [] };
}

import { compileKdpl, digestOf, KDPL_LIMITS, tokenize, VOCABULARY, type Compiled, type Diagnostic } from '../../../../src/quant/kdpl';
import type { PlanReview, PolicyReview } from '../../../../src/quant/policy-review';
import { enforceRules, evaluateFacts, SYMBOLIC_VERSION, type Outcome, type Policy } from '../../../../src/quant/symbolic';
import { checkPlans, type CheckedPlan, type PolicyView } from './policyView';

const draft = (id: string, title: string, rules: string) => `kdpl 1.0\n\npolicy ${id} version 1.0.0 "${title}" {\n${rules}\n}\n`;
/** The last three show a refusal or a result that withholds. None of them states its result here. */
export const TEMPLATES: Array<{ id: string; name: string; group: 'Start from a policy' | 'See a problem'; source: string }> = [
  { id: 'guardrails', name: 'Release guardrails', group: 'Start from a policy', source: draft('release.guardrails', 'Release guardrails', `  # A plan must be likely to work, and small enough to review.
  rule enough-chance "The plan is likely to meet its date" {
    priority 300
    require chance.plan >= 80%
    otherwise "The chance of meeting the date is below 80%."
  }

  rule few-changes "The plan stays small" {
    priority 200
    require changes.count <= 3
    otherwise "The plan needs more than three changes."
  }

  approval second-reviewer "Two people review a less certain plan" {
    when chance.plan < 90%
    require approvals.recorded >= 2
    otherwise "Two people must approve a plan with a chance below 90%."
  }`) },
  { id: 'date', name: 'Keep the agreed date', group: 'Start from a policy', source: draft('release.agreed-date', 'Keep the agreed date', `  rule keep-date "The release date does not move" {
    priority 400
    require deadline.move = 0 days
    otherwise "The plan moves the release date."
  }

  rule original-date "The plan is likely to meet the original date" {
    require chance.original >= 75% and model.feasible is yes
    otherwise "The chance of meeting the original date is below 75%."
  }`) },
  { id: 'fresh', name: 'Fresh evidence in the agreed scope', group: 'Start from a policy', source: draft('evidence.strict', 'Fresh evidence in the agreed scope', `  # Stricter than the built-in limit of 24 hours.
  rule four-hours "Jira was read in the last four hours" {
    when evidence.live is yes
    require evidence.age <= 4 hours
    otherwise "The evidence is older than four hours."
  }

  rule scope "The plan stays inside the authorized scope" {
    require scope.authorized is yes and scope.mandatory-kept is yes and evidence.complete is yes
    otherwise "The plan leaves the authorized scope, or the evidence is incomplete."
  }`) },
  { id: 'cost', name: 'Cost limit without cost evidence', group: 'See a problem', source: draft('budget.limit', 'Cost limit', `  # Jira holds no cost, so nothing shows that this limit is met.
  rule cost-limit "The plan stays within the budget" {
    require cost.total <= 50000
    otherwise "The plan costs more than 50,000."
  }`) },
  { id: 'contradiction', name: 'Two rules that contradict each other', group: 'See a problem', source: draft('release.contradiction', 'Rules from two teams', `  rule at-least-three "Team A wants at least three changes" {
    require changes.count >= 3
    otherwise "The plan has fewer than three changes."
  }

  rule at-most-two "Team B wants at most two changes" {
    require changes.count <= 2
    otherwise "The plan has more than two changes."
  }`) },
  { id: 'bypass', name: 'Attempt to bypass a built-in rule', group: 'See a problem', source: draft('release.shortcut', 'Skip the overlap rule', `  disable king.overlap-confirmed

  rule king.overlap-confirmed "Replace the built-in rule" {
    require overlap.unconfirmed <= 5
    otherwise "More than five overlaps have no reason."
  }

  rule more-overlaps "Allow one overlap without a reason" {
    require overlap.unconfirmed <= 1
    otherwise "More than one overlap has no reason."
  }`) },
  { id: 'syntax', name: 'Text with mistakes', group: 'See a problem', source: draft('release.mistakes', 'A draft with mistakes', `  rule enough-chance "The plan is likely to meet its date" {
    require chance.plan => 80%
    otherwise "The chance is below 80%."
  }

  rule few-changes "The plan stays small" {
    require changes.count <= 3
  }`) },
];

/* ---------- Highlighting, from the tokens that the parser itself reads ---------- */

const CLAUSES = new Set(['kdpl', 'policy', 'version', 'rule', 'approval', 'priority', 'when', 'require', 'otherwise']);
const WORDS = new Set(['and', 'or', 'not', 'is', 'yes', 'no', 'hour', 'hours', 'day', 'days']);
export type Piece = { text: string; kind: 'plain' | 'clause' | 'word' | 'fact' | 'number' | 'string' | 'comment' | 'symbol'; wrong: boolean };
export function highlight(source: string, problems: Diagnostic[]): Piece[] {
  if (source.length > KDPL_LIMITS.source) return [{ text: source, kind: 'plain', wrong: false }];
  const pieces: Piece[] = []; let at = 0;
  const add = (start: number, end: number, kind: Piece['kind']) => { if (end > start) pieces.push({ text: source.slice(start, end), kind, wrong: /\S/.test(source.slice(start, end)) && problems.some((item) => item.start < end && item.end > start) }); };
  for (const token of tokenize(source).tokens) {
    add(at, token.start, 'plain');
    add(token.start, token.end, token.kind !== 'word' ? token.kind : CLAUSES.has(token.text) ? 'clause' : WORDS.has(token.text) ? 'word' : Object.hasOwn(VOCABULARY, token.text) ? 'fact' : 'plain'); at = token.end;
  }
  add(at, source.length, 'plain'); return pieces;
}

/* ---------- Evaluation ---------- */

export interface DraftResult {
  review: PolicyReview; plans: CheckedPlan[]; policy: Policy; policyDigest: string; at: number;
  /** Plans the last search withheld and put forward. The draft changes neither. */
  withheldBefore: CheckedPlan | null; putForward: CheckedPlan | null;
  passed: number; tested: number;
  /** How often each result occurs, over the rules of the draft and every tested plan. */
  outcomes: Record<Outcome, number>;
}
type Sound = Extract<Compiled, { ok: true }>;

/**
 * Checks the plans of the last search against the built-in rules, the limits of that
 * search and this draft, through the same core as the server. It reads Jira for nothing,
 * stores nothing, and its result is used by no other page.
 */
export async function evaluateDraft(compiled: Sound, active: PolicyView, capturedAt: string, now: number): Promise<DraftResult> {
  const limits = active.review.policies.find((policy) => policy.provenance.source === 'user-limits') ?? null;
  const enforced = enforceRules(limits, [compiled.policy]);
  // A search that could not be read stays unread: its problem withholds here as well.
  const rules = { ...enforced, problems: [...active.review.problems, ...enforced.problems] };
  const policyDigest = await digestOf(compiled.canonical);
  const plans = await Promise.all(active.review.plans.map(async ({ id, facts: saved }): Promise<PlanReview> => {
    // Live evidence has aged since the search. Synthetic evidence has no age.
    const facts = saved.evidenceIsLive === true ? { ...saved, evidenceAgeHours: Math.max(0, (now - Date.parse(capturedAt)) / 3_600_000) } : saved;
    const evaluation = evaluateFacts(rules, facts);
    return { id, facts, ...evaluation, digest: await digestOf(JSON.stringify({ policyDigest, limits, id, facts, evaluation })) };
  }));
  const review: PolicyReview = { algorithmVersion: SYMBOLIC_VERSION, ...rules, plans, digest: await digestOf(JSON.stringify(plans.map((plan) => plan.digest))) };
  const checked = checkPlans(review, active.plans); const find = (plan: CheckedPlan | null) => checked.find((item) => item.id === plan?.id) ?? null;
  const tested = plans.filter((plan) => plan.id !== 'baseline'); const outcomes: DraftResult['outcomes'] = { SATISFIED: 0, VIOLATED: 0, UNKNOWN: 0, CONFLICT: 0 };
  for (const plan of tested) for (const row of plan.trace) if (row.policyId === compiled.policy.id && row.outcome) outcomes[row.outcome] += 1;
  return { review, plans: checked, policy: compiled.policy, policyDigest, at: now, withheldBefore: find(active.heldBack), putForward: find(active.chosen), passed: tested.filter((plan) => plan.eligibility === 'ELIGIBLE').length, tested: tested.length, outcomes };
}

/* ---------- Files ---------- */

/** A file is taken only when it holds one valid policy. Otherwise the editor keeps its text. */
export async function readPolicyFile(file: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<{ ok: true; source: string } | { ok: false; reason: string }> {
  const refuse = (reason: string) => ({ ok: false as const, reason });
  if (!/\.kdpl$/i.test(file.name)) return refuse('Choose a file with the ending .kdpl.');
  // One character takes at most three bytes here, so a larger file cannot fit.
  if (file.size > KDPL_LIMITS.source * 3) return refuse(`The file is too large. A policy may have ${KDPL_LIMITS.source} characters.`);
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n'); } catch { return refuse('The file is not UTF-8 text.'); }
  const { diagnostics: [first] } = compileKdpl(source);
  return first ? refuse(`Line ${first.line}, column ${first.column}: ${first.message}`) : { ok: true, source };
}

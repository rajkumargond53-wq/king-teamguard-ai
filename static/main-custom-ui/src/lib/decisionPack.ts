import { percentText } from '../../../../src/quant/interpretation';
import type { DecisionAnalysisResponseV1 } from '../types';
import type { ReceiptStatus } from './decisionBrief';
import type { ExecutiveDecision } from './executiveDecision';
import { deadlineBasis, deadlineMove, percent } from './recoveryView';
import type { Passport } from '../../../../src/passport/spec';

/**
 * Text that leaves the app. The pack is plain data first, and each format escapes
 * it once at the end. Issue titles and reasons come from people, so they can hold
 * markup, links or mentions, and none of those may become active after a paste.
 */
export type PackSection = { title: string; lines: string[] };
export type DecisionPack = { title: string; notice: string | null; sections: PackSection[]; short: PackSection[] };
export type PackFormat = 'jira' | 'confluence' | 'markdown';
export type PackInput = { analysis: DecisionAnalysisResponseV1; decision: ExecutiveDecision; receipt: ReceiptStatus & { checkedAt?: string } | null; passport?: Passport | null; scope: string; hideNames: boolean; now?: number };

const receiptText: Record<NonNullable<ReceiptStatus>['status'], string> = {
  loading: 'being checked, no result yet', verified: 'verified by recalculation', tampered: 'FAILED the integrity check', invalid: 'could not be read',
  'unsupported-version': 'not checkable by this version', failed: 'check did not finish, not verified',
};

export function buildDecisionPack({ analysis, decision: named, receipt, passport, scope: namedScope, hideNames, now = Date.now() }: PackInput): DecisionPack {
  // Names are taken out of each VALUE before it enters a sentence. Labels, digests,
  // versions and units are written below and never pass through the redaction, so
  // "SHA-256" or "P80" cannot be mistaken for an issue.
  const hide = hideNames ? nameRemover(analysis) : (text: string) => text;
  const scope = hideNames ? 'the project' : namedScope;
  const decision = { ...named, reasons: named.reasons.map(hide), limitations: named.limitations.map(hide), approval: hide(named.approval),
    plan: named.plan && { ...named.plan, label: hide(named.plan.label), tradeOff: hide(named.plan.tradeOff) },
    rejected: named.rejected.map((item) => ({ ...item, label: hide(item.label), reason: hide(item.reason) })) };
  const synthetic = analysis.evidenceSource === 'synthetic-scenario'; const { plan, view } = decision;
  const basis = plan ? deadlineBasis(plan, decision.target) : null; const moved = deadlineMove(plan?.intervention ?? null);
  const digest = analysis.phase3b?.mode === 'receipt' ? (analysis.phase3b.result as { mathematicalResultHash?: string } | null)?.mathematicalResultHash ?? null : null;
  const count = (source: string) => analysis.evidence.issues.filter((issue) => issue.durationSource === source).length;
  const hours = Math.max(0, (now - Date.parse(analysis.capturedAt)) / 3_600_000);
  const checked = receipt ? `${receiptText[receipt.status]}${receipt.checkedAt && receipt.status !== 'loading' ? ` at ${receipt.checkedAt}` : ''}` : 'not checked in this session';
  const days = analysis.monteCarlo?.completionDays;
  const overlaps = analysis.recovery?.options.confirmedOverlaps ?? [];
  const intelligence = analysis.intelligence;
  const robustness = intelligence?.robustness;
  const counterfactual = intelligence?.counterfactual;
  const review = view?.policy;
  const intelligenceReview = intelligence?.state === 'complete' ? intelligence.review : null;
  const recommended = intelligence?.state === 'complete' && intelligence.decision.kind === 'RECOMMEND'
    && intelligence.recommended?.id === intelligence.decision.planId
    && intelligenceReview?.plans.some((item) => item.id === intelligence.decision.planId && item.eligibility === 'ELIGIBLE')
    ? intelligence.recommended : null;
  const coversIntelligence = !intelligenceReview || passport?.sections.intelligence?.result.resultDigest === intelligence?.resultDigest;
  const matchingPassport = passport && digest && passport.sections.mathematics?.receipt.mathematicalResultHash === digest
    && (passport.sections.policy?.reviewDigest ?? null) === (review?.review.digest ?? null) && coversIntelligence ? passport : null;

  const verdict = { title: `Verdict: ${decision.verdict}`, lines: decision.reasons };
  const recovery = { title: 'Recovery plan', lines: plan ? [
    `${plan.label}.`,
    basis!.moved ? `Chance on the later date: ${percent(basis!.proposed)}. Chance on the original date: ${percent(basis!.original)}.` : decision.probability === null || basis!.proposed === null ? `P80 finish: ${view!.baseline.outcome.p80Days.toFixed(1)} business days now, ${plan.outcome.p80Days.toFixed(1)} with the plan (modeled).` : `Chance of meeting the deadline: ${percent(decision.probability)} now, ${percent(basis!.proposed)} with the plan (modeled).`,
    ...(decision.interpretation?.note ? [decision.interpretation.note] : []),
    `Deadline: ${decision.deadline ?? 'not set'}${moved ? `, moved by ${moved} business ${moved === 1 ? 'day' : 'days'}` : ', unchanged'}.`,
    `Trade-off: ${plan.tradeOff}`, plan.costImpact === null ? 'Cost: not assessed.' : 'Cost: see the supplied cost evidence.',
  ] : recommended ? [
    hide(`Advanced Decision Intelligence recommends ${recommended.label} for human review.`),
    `Modeled P80: ${intelligence?.baseline?.p80Days.toFixed(1) ?? 'unavailable'} business days now, ${recommended.p80Days.toFixed(1)} with the plan.`,
    `Modeled chance on the original date: ${percent(recommended.chanceOriginal)}. Chance on the plan date: ${percent(recommended.chancePlan)}.`,
  ] : intelligence?.state === 'complete' ? (intelligence.decision.kind === 'RECOMMEND'
    ? ['The export has no eligible policy result for the Advanced Decision Intelligence recommendation.']
    : [hide(intelligence.headline), ...intelligence.decision.reasons.map(hide)])
    : [!view ? 'No recovery option was tested.' : decision.interpretation?.reason ?? 'The tested plans used another required chance, so none is put forward.'] };
  const approval = { title: 'Approval', lines: [recommended && !plan ? 'Separate human approval is required under the applicable policy.' : decision.approval, 'This text is not an approval and does not authorize a change in Jira.'] };
  const evidence = { title: 'Evidence and verification', lines: [
    synthetic ? 'Source: synthetic scenario. Nothing here comes from Jira.' : `Source: Jira, read with the author's permissions at ${analysis.capturedAt} (${hours < 1 ? 'less than an hour' : `${Math.floor(hours)} hours`} before this export).`,
    `Receipt SHA-256: ${digest ?? 'no receipt was created'}.`, `Receipt status: ${digest ? checked : 'not available'}.`,
  ] };
  const policy = { title: 'Policy', lines: [
    `Required chance for GO: ${decision.target === null ? 'not set' : percentText(decision.target)}.`, `Chance of the current plan: ${percent(decision.probability)}.`,
    ...(review ? [review.summary.coverage, review.summary.conflicts, ...review.sentences, `Policy evidence SHA-256: ${review.review.digest}.`].map(hide)
      : intelligenceReview && intelligence ? [
        `Advanced Decision Intelligence policy check: ${intelligence.certificate.plansEligible} eligible of ${intelligence.certificate.plansEvaluated} evaluated plans.`,
        `Policy evidence SHA-256: ${intelligenceReview.digest}.`,
      ] : ['No candidate policy evaluation is attached to this analysis.']),
  ] };
  const scenario = { title: 'Counterfactual alternatives', lines: counterfactual?.state === 'computed' ? [
    ...counterfactual.items.slice(0, 5).map((item) => hide(`${item.changes.join(' and ')}. Modeled chance: ${percent(item.chanceBefore)} before, ${percent(item.chanceAfter)} after. Requires human review.`)),
    ...(counterfactual.none ? [hide(counterfactual.none)] : []),
    ...(counterfactual.items.length > 5 ? [`${counterfactual.items.length - 5} further results in Decision Lab.`] : []),
    ...(counterfactual.requiresConfirmation.length ? [`${counterfactual.requiresConfirmation.length} alternatives require confirmation and are withheld.`] : []),
    ...counterfactual.limitations.map(hide),
  ] : [hide(counterfactual?.reason ?? 'Counterfactual search is unavailable for this analysis.')] };
  const stress = { title: 'Robustness', lines: robustness?.state === 'computed' && robustness.summary ?
    [hide(`${robustness.subject?.label ?? 'Modeled plan'} held in ${robustness.summary.holds} of ${robustness.summary.scenarios} applicable stress scenarios.`),
      `Worst modeled chance: ${percent(robustness.summary.worstChance)}.`, `Stress algorithm: ${robustness.algorithmVersion}.`]
    : [hide(robustness?.reason ?? 'No robustness result is attached to this analysis.')] };
  const pack: DecisionPack = {
    title: `TeamGuard decision: ${scope}`, notice: synthetic ? 'SYNTHETIC DATA, NOT FROM JIRA' : null,
    short: [verdict, recovery, approval, evidence],
    sections: [verdict,
      policy,
      { title: 'Modeled outcome of the current plan', lines: days ? [`Total schedule in business days: P50 ${days.p50Days.toFixed(1)}, P80 ${days.p80Days.toFixed(1)}, P95 ${days.p95Days.toFixed(1)}.`, `${analysis.monteCarlo!.runCount} simulated runs with seed ${analysis.monteCarlo!.seed}.`, ...(analysis.remaining?.completionDays ? [`Open work only: P80 ${analysis.remaining.completionDays.p80Days.toFixed(1)} business days.`] : [])] : ['Not available.'] },
      recovery,
      ...(decision.rejected.length ? [{ title: 'Alternatives not chosen', lines: decision.rejected.map((item) => `${item.label} (${item.probability === null ? `P80 finish ${item.p80Days.toFixed(1)} days` : percent(item.probability)}). ${item.reason}`) }] : []),
      scenario,
      stress,
      approval,
      { title: 'Assumptions', lines: [`Durations: ${synthetic ? `${count('synthetic-scenario')} synthetic` : `${count('jira-original-estimate')} from Jira`}, ${count('human-estimate')} entered by the author, ${count('missing')} missing.`, `Calendar: ${analysis.evidence.calendar}.`,
        ...overlaps.map((item) => `${hide(item.successor)} can start before ${hide(item.predecessor)} finishes. Recorded reason: ${hideNames ? 'withheld' : item.evidence}`)] },
      { title: 'Limits', lines: decision.limitations },
      evidence,
      { title: 'Decision Passport reference', lines: matchingPassport ? [
        `Passport SHA-256 root: ${matchingPassport.digests.root}.`, `Passport format: ${matchingPassport.schema}. Created at ${matchingPassport.createdAt}.`,
        'A reference to the evidence bundle carries no signer or execution authorization claim.',
      ] : ['No matching Decision Passport is attached to the current receipt and policy review.'] },
      { title: 'Reproducibility', lines: [`Project: ${analysis.evidence.issues.length} issues in ${scope}.`, `Engine: ${analysis.algorithmVersion}. Verdict rules: ${decision.algorithmVersion}.`, `Input SHA-256: ${analysis.inputHash}.`, ...(view?.digest ? [`Proposal evidence SHA-256: ${view.digest}.`] : []), 'The hashes show whether content changed. They are not signatures and do not prove that estimates are right.', ...(hideNames ? ['Issue and project names are hidden. The hashes still match the original evidence for anyone who already has it.'] : [])] },
    ],
  };
  return pack;
}

/** Words the app itself writes in capitals. A project may share one as its key. */
const OWN_WORDS = new Set(['GO', 'NO', 'AT', 'RISK', 'INSUFFICIENT', 'EVIDENCE', 'SHA', 'UTC', 'P50', 'P80', 'P95', 'JIRA', 'WARNING', 'FAILED']);
/** Standard names that have the shape of an issue key. */
const STANDARDS = new Set(['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'UTF-8', 'UTF-16', 'ISO-8601']);

/**
 * Build one function that takes names out of a value. Known issues get a stable
 * stand-in ("Issue 3"), so a reader can still follow the plan. Anything else with
 * the shape of an issue key comes from outside the selection and is also hidden.
 */
function nameRemover(analysis: DecisionAnalysisResponseV1): (text: string) => string {
  const issues = new Map(analysis.evidence.issues.map((issue, index) => [issue.key, `Issue ${index + 1}`]));
  const projects = new Set(analysis.evidence.issues.map((issue) => issue.key.slice(0, issue.key.lastIndexOf('-'))));
  return (text) => text
    .replace(/(?<![A-Za-z0-9_])[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}(?![A-Za-z0-9_])/g, (key) => issues.get(key) ?? (STANDARDS.has(key) && !projects.has(key.split('-')[0]) ? key : 'another issue'))
    .replace(/(?<![A-Za-z0-9_])[A-Z][A-Z0-9_]{0,49}(?![A-Za-z0-9_])/g, (word) => projects.has(word) && !OWN_WORDS.has(word) ? 'the project' : word);
}

/** Control and direction characters can hide or reorder text, so they never leave. */
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
export const escapeHtml = (text: string) => clean(text).replace(/[&<>"']/g, (mark) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[mark]!);
/** Also breaks bare links and mentions, which many Markdown viewers activate. */
export const escapeMarkdown = (text: string) => clean(text).replace(/[\\`*_{}[\]<>#|~!]/g, '\\$&').replace(/:\/\//g, ':\u200b//').replace(/www\./gi, (match) => `${match.slice(0, 3)}\u200b.`).replace(/@/g, '@\u200b');
/** Old Jira editors read [~name] as a mention and [text|url] as a link. */
const escapePlain = (text: string) => clean(text).replace(/\[(?=[~^#]|[^\]]*\|)/g, '[ ').replace(/@/g, '@\u200b');

const sectionsFor = (pack: DecisionPack, format: PackFormat) => format === 'jira' ? pack.short : pack.sections;
const FOOT = 'Model results are not delivery commitments.';
export function packToHtml(pack: DecisionPack, format: PackFormat): string {
  return `<h2>${escapeHtml(pack.title)}</h2>${pack.notice ? `<p><strong>${escapeHtml(pack.notice)}</strong></p>` : ''}${sectionsFor(pack, format).map((section) => `<h3>${escapeHtml(section.title)}</h3><ul>${section.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`).join('')}<p>${FOOT}</p>`;
}
export function packToText(pack: DecisionPack, format: PackFormat): string {
  return [escapePlain(pack.title), ...(pack.notice ? [escapePlain(pack.notice)] : []), ...sectionsFor(pack, format).map((section) => `${escapePlain(section.title)}\n${section.lines.map((line) => `- ${escapePlain(line)}`).join('\n')}`), FOOT].join('\n\n');
}
export function packToMarkdown(pack: DecisionPack): string {
  return `${[`# ${escapeMarkdown(pack.title)}`, ...(pack.notice ? [`**${escapeMarkdown(pack.notice)}**`] : []), ...pack.sections.map((section) => `## ${escapeMarkdown(section.title)}\n\n${section.lines.map((line) => `- ${escapeMarkdown(line)}`).join('\n')}`), FOOT].join('\n\n')}\n`;
}

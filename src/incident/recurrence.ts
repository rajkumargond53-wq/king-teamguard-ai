/**
 * Incident recurrence: do incidents keep coming back in the same place, and is there evidence that the cause was fixed?
 *
 * This is evidence analysis, not a new mathematical engine. It only counts, compares sets and applies explicit, written
 * rules to incident records the person was already allowed to read in Jira. It is deterministic: the same records, window
 * and clock always give byte-identical results, and the result carries a SHA-256 digest made with the Passport's own
 * canonical JSON (src/passport/canonical.ts, src/passport/sha256.ts), so anyone holding the input can replay it.
 *
 * What it does NOT do, by design:
 *   - It never claims a cause. Shared components, labels or words are CORRELATION. Only a causal link a person recorded in
 *     Jira (link text containing "cause") is shown as RECORDED_CAUSE, and it is still labelled as a person's statement.
 *   - It never turns counts into a probability. The recurrence level is a named rule over counts and dates, and the rule
 *     is returned with the result.
 *   - It abstains when there is too little history, rather than reporting "no risk".
 *   - It changes nothing: no issue is reopened, no remediation runs, nothing is written anywhere.
 */
import { canonical } from '../passport/canonical';
import { sha256Hex } from '../passport/sha256';

export const RECURRENCE_VERSION = 'king-incident-recurrence.1.0.0';

/** Bounds. Every list in the input and output is capped, so a large project cannot make the analysis unbounded. */
export const RECURRENCE_LIMITS = {
  incidents: 500,
  /** An abstention below this many incidents in the window. */
  minIncidents: 5,
  /** An abstention when the incidents span fewer days than this. */
  minHistoryDays: 30,
  /** A pattern needs at least this many incidents. */
  minOccurrences: 3,
  patterns: 10,
  similar: 5,
  /** Similar incidents below this weighted overlap are not shown. */
  minSimilarity: 0.2,
  wordsPerIncident: 6,
  componentsPerIncident: 20,
  labelsPerIncident: 20,
  linksPerIncident: 50,
} as const;

export interface IncidentLink {
  /** The link as read from this incident's side, for example "is caused by", "is fixed by", "relates to". */
  relation: string;
  issueKey: string;
  /** The linked issue's type and status category, as Jira returned them with the link. */
  issueType: string | null;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
}
export interface IncidentRecord {
  key: string; projectKey: string; issueType: string; summary: string;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  created: string; resolved: string | null; resolution: string | null;
  components: string[]; labels: string[]; links: IncidentLink[];
}
export interface RecurrenceInput {
  /** Where the records came from. Synthetic records are never described as Jira evidence. */
  source: 'jira' | 'synthetic';
  incidents: IncidentRecord[];
  /** The issue types counted as incidents; a link to any other type can be remediation work. */
  incidentTypes: string[];
  asOf: string;
  windowDays: number;
  /** Whether the read stopped at its cap. A partial read is reported as a limitation. */
  retrieval: { state: 'complete' | 'partial'; read: number; cap: number };
}

export type FeatureKind = 'component' | 'label' | 'word';
export interface Feature { kind: FeatureKind; value: string }
export type RecurrenceLevel = 'HIGH' | 'MODERATE' | 'LOW';
export interface RootCauseIndicator { code: 'RECURRED_AFTER_RESOLUTION' | 'CLOSED_WITHOUT_FIX' | 'NO_REMEDIATION_LINKED' | 'STILL_OPEN'; explanation: string; issueKeys: string[] }
export interface Pattern {
  id: string;
  features: Feature[];
  /** CORRELATION unless a person recorded a causal link in Jira between issues of this pattern or to a shared issue. */
  basis: 'CORRELATION' | 'RECORDED_CAUSE';
  basisExplanation: string;
  recordedCauses: Array<{ incidentKey: string; relation: string; issueKey: string }>;
  incidentKeys: string[];
  occurrences: number; firstSeen: string; lastSeen: string; daysSinceLast: number;
  /** Observed count per 30 days over the analysis window. A description of the past, not a forecast. */
  observedPer30Days: number;
  recurredAfterResolution: number;
  open: number;
  remediation: { completed: string[]; open: string[] };
  indicators: RootCauseIndicator[];
  level: RecurrenceLevel;
  levelRule: string;
}
export interface SimilarIncident { key: string; score: number; shared: Feature[] }
export interface Recommendation {
  id: string; patternId: string; action: string; why: string; evidenceKeys: string[];
  /** Always true: a recommendation is for a person to review. TeamGuard does not act on it. */
  requiresHumanReview: true;
  /** Where in TeamGuard the next step can be checked, when there is one. */
  next: { label: string; target: 'decision-lab'; view: 'intelligence' | 'rescue' } | null;
}
export interface RecurrenceResult {
  algorithmVersion: typeof RECURRENCE_VERSION;
  source: RecurrenceInput['source'];
  state: 'ANALYSED' | 'NO_REPEATED_PATTERN' | 'ABSTAINED';
  /** Why the analysis abstained, or null. */
  abstention: string | null;
  limitations: string[];
  counted: { incidents: number; excludedOutsideWindow: number; excludedInvalid: number; excludedDuplicates: number; historyDays: number; windowDays: number };
  patterns: Pattern[];
  /** The incidents most like the most recent open incident (or the most recent one), with what they share. */
  similar: { to: string | null; incidents: SimilarIncident[] };
  recommendations: Recommendation[];
  /** The levels' rules, stated once for the reader. */
  rules: string[];
  causationNote: string;
  digest: string;
}

const DAY = 86_400_000;
const STOP = new Set(('this that with from have been were when after before into over under than then they them their there about which while where would could should does done failed failure error errors issue issues incident incidents problem problems ' +
  'cannot unable during because users user some more most other again still also only just very what your will within without page pages time times prod production').split(' '));
/** Resolutions that close an incident without a fix. A recurrence after one of these is expected, not surprising. */
const NOT_FIXED = /^(cannot reproduce|won'?t (do|fix)|incomplete|not a bug|declined|obsolete)$/i;
const DUPLICATE = /^duplicate$/i;
const CAUSE = /caus/i;
const FIX = /(fix|resolv|remediat|implement|address)/i;

const day = (iso: string) => Math.floor(Date.parse(iso) / DAY);
const sorted = (values: Iterable<string>) => [...new Set(values)].sort();
const featureId = (feature: Feature) => `${feature.kind}:${feature.value}`;
const clean = (value: unknown, max: number) => typeof value === 'string' ? value.normalize('NFC').trim().slice(0, max) : '';
const validTime = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** The comparable features of one incident: its components, its labels (TeamGuard's own excluded) and up to six words. */
export function features(incident: IncidentRecord): Feature[] {
  const out = new Map<string, Feature>();
  const put = (kind: FeatureKind, raw: string) => { const value = raw.toLowerCase().trim(); if (value) out.set(`${kind}:${value}`, { kind, value }); };
  for (const component of incident.components.slice(0, RECURRENCE_LIMITS.componentsPerIncident)) put('component', component);
  for (const label of incident.labels.slice(0, RECURRENCE_LIMITS.labelsPerIncident)) if (!/^teamguard-/i.test(label)) put('label', label);
  const words = sorted((incident.summary.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((word) => !STOP.has(word) && !/^\d+$/.test(word))).slice(0, RECURRENCE_LIMITS.wordsPerIncident);
  for (const word of words) put('word', word);
  return [...out.values()].sort((a, b) => featureId(a).localeCompare(featureId(b)));
}

/** Weighted overlap of two feature sets: components and labels count 1, words 0.5. 0 means nothing shared, 1 identical. */
export function similarity(a: Feature[], b: Feature[]): { score: number; shared: Feature[] } {
  const weight = (feature: Feature) => feature.kind === 'word' ? 0.5 : 1;
  const left = new Map(a.map((f) => [featureId(f), f])); const right = new Map(b.map((f) => [featureId(f), f]));
  const shared = [...left.keys()].filter((id) => right.has(id)).map((id) => left.get(id)!);
  const union = new Map([...left, ...right]);
  const total = [...union.values()].reduce((sum, f) => sum + weight(f), 0);
  const score = total ? shared.reduce((sum, f) => sum + weight(f), 0) / total : 0;
  return { score: Math.round(score * 1000) / 1000, shared };
}

/** Normalises and bounds the input, dropping anything malformed. Returns the incidents in the window, oldest first. */
function prepare(input: RecurrenceInput) {
  const asOf = Date.parse(input.asOf);
  const windowDays = Number.isSafeInteger(input.windowDays) ? Math.min(Math.max(input.windowDays, 1), 3650) : 365;
  const seen = new Set<string>(); let invalid = 0; let outside = 0;
  const kept: IncidentRecord[] = [];
  for (const raw of (Array.isArray(input.incidents) ? input.incidents : []).slice(0, RECURRENCE_LIMITS.incidents)) {
    const key = clean(raw?.key, 40);
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key) || seen.has(key) || !validTime(raw.created) || (raw.resolved !== null && !validTime(raw.resolved))) { invalid += 1; continue; }
    seen.add(key);
    const created = Date.parse(raw.created);
    if (!Number.isFinite(asOf) || created > asOf || asOf - created > windowDays * DAY) { outside += 1; continue; }
    kept.push({
      key, projectKey: clean(raw.projectKey, 40), issueType: clean(raw.issueType, 60), summary: clean(raw.summary, 300),
      statusCategory: (['new', 'indeterminate', 'done'] as const).includes(raw.statusCategory as never) ? raw.statusCategory : 'unknown',
      created: new Date(created).toISOString(), resolved: raw.resolved ? new Date(Date.parse(raw.resolved)).toISOString() : null,
      resolution: raw.resolution ? clean(raw.resolution, 60) : null,
      components: sorted((Array.isArray(raw.components) ? raw.components : []).map((v) => clean(v, 100)).filter(Boolean)),
      labels: sorted((Array.isArray(raw.labels) ? raw.labels : []).map((v) => clean(v, 100)).filter(Boolean)),
      links: (Array.isArray(raw.links) ? raw.links : []).slice(0, RECURRENCE_LIMITS.linksPerIncident)
        .filter((link) => /^[A-Z][A-Z0-9_]*-\d+$/.test(clean(link?.issueKey, 40)))
        .map((link) => ({ relation: clean(link.relation, 60).toLowerCase(), issueKey: clean(link.issueKey, 40), issueType: link.issueType ? clean(link.issueType, 60) : null,
          statusCategory: (['new', 'indeterminate', 'done'] as const).includes(link.statusCategory as never) ? link.statusCategory : 'unknown' as const }))
        .sort((a, b) => `${a.issueKey} ${a.relation}`.localeCompare(`${b.issueKey} ${b.relation}`)),
    });
  }
  kept.sort((a, b) => a.created.localeCompare(b.created) || a.key.localeCompare(b.key));
  return { kept, invalid, outside, windowDays, asOf };
}

const LEVEL_RULES: Record<RecurrenceLevel, string> = {
  HIGH: 'HIGH: the pattern came back after a resolution at least twice, or came back after a resolution and last occurred within 30 days.',
  MODERATE: 'MODERATE: the pattern came back after a resolution once, or occurred at least four times with the last within 90 days.',
  LOW: 'LOW: the pattern repeated, but neither rule above applies.',
};

function analysePattern(id: string, group: Feature[], members: IncidentRecord[], context: { asOf: number; windowDays: number; incidentTypes: Set<string>; keys: Set<string> }): Pattern {
  const keys = members.map((m) => m.key);
  // Recurrence after resolution: an incident created after an earlier member was resolved with a real fix (not
  // "Duplicate", not "Cannot reproduce"). Each later incident is counted once.
  let recurred = 0; const recurredKeys: string[] = [];
  for (const [index, incident] of members.entries()) {
    const fixedBefore = members.slice(0, index).some((earlier) => earlier.resolved && Date.parse(earlier.resolved) < Date.parse(incident.created)
      && !DUPLICATE.test(earlier.resolution ?? '') && !NOT_FIXED.test(earlier.resolution ?? ''));
    if (fixedBefore) { recurred += 1; recurredKeys.push(incident.key); }
  }
  const open = members.filter((m) => m.statusCategory !== 'done');
  const notFixed = members.filter((m) => m.statusCategory === 'done' && NOT_FIXED.test(m.resolution ?? ''));
  // Remediation work: a linked issue that is not itself an incident, linked with a fix-like relation or any relation from a
  // resolved incident. Only the link is evidence; that the work fixed anything is not known here.
  const remediationCompleted = new Set<string>(); const remediationOpen = new Set<string>();
  const withoutRemediation: string[] = [];
  const causes: Pattern['recordedCauses'] = [];
  for (const incident of members) {
    let linkedWork = false;
    for (const link of incident.links) {
      if (CAUSE.test(link.relation)) causes.push({ incidentKey: incident.key, relation: link.relation, issueKey: link.issueKey });
      const isIncident = link.issueType ? context.incidentTypes.has(link.issueType.toLowerCase()) : context.keys.has(link.issueKey);
      if (isIncident) continue;
      if (FIX.test(link.relation) || incident.statusCategory === 'done') {
        linkedWork = true;
        (link.statusCategory === 'done' ? remediationCompleted : remediationOpen).add(link.issueKey);
      }
    }
    if (incident.statusCategory === 'done' && !linkedWork && !DUPLICATE.test(incident.resolution ?? '')) withoutRemediation.push(incident.key);
  }
  const indicators: RootCauseIndicator[] = [];
  if (recurred) indicators.push({ code: 'RECURRED_AFTER_RESOLUTION', explanation: `${recurred} incident${recurred === 1 ? '' : 's'} came back after an earlier one was resolved.`, issueKeys: recurredKeys });
  if (notFixed.length) indicators.push({ code: 'CLOSED_WITHOUT_FIX', explanation: `${notFixed.length} closed as ${sorted(notFixed.map((m) => m.resolution ?? '')).join(' or ')}.`, issueKeys: notFixed.map((m) => m.key) });
  if (withoutRemediation.length) indicators.push({ code: 'NO_REMEDIATION_LINKED', explanation: `${withoutRemediation.length} resolved without any linked remediation work.`, issueKeys: withoutRemediation });
  if (open.length) indicators.push({ code: 'STILL_OPEN', explanation: `${open.length} still open.`, issueKeys: open.map((m) => m.key) });

  const last = members[members.length - 1]; const first = members[0];
  const daysSinceLast = Math.max(0, Math.floor((context.asOf - Date.parse(last.created)) / DAY));
  const level: RecurrenceLevel = recurred >= 2 || (recurred >= 1 && daysSinceLast <= 30) ? 'HIGH' : recurred >= 1 || (members.length >= 4 && daysSinceLast <= 90) ? 'MODERATE' : 'LOW';
  const uniqueCauses = causes.filter((item, index) => causes.findIndex((other) => other.incidentKey === item.incidentKey && other.issueKey === item.issueKey) === index);
  const basis = uniqueCauses.length ? 'RECORDED_CAUSE' : 'CORRELATION';
  return {
    id, features: group, basis,
    basisExplanation: basis === 'RECORDED_CAUSE'
      ? 'A person recorded a causal link in Jira for some of these incidents. That is their statement; TeamGuard has not confirmed it.'
      : `These incidents share ${group.map(describe).join(', ')}. That is a correlation, not a confirmed cause.`,
    recordedCauses: uniqueCauses, incidentKeys: keys, occurrences: members.length, firstSeen: first.created, lastSeen: last.created, daysSinceLast,
    observedPer30Days: Math.round((members.length / context.windowDays) * 30 * 100) / 100,
    recurredAfterResolution: recurred, open: open.length,
    remediation: { completed: sorted(remediationCompleted), open: sorted(remediationOpen) },
    indicators, level, levelRule: LEVEL_RULES[level],
  };
}

export function describe(feature: Feature): string {
  return feature.kind === 'component' ? `component “${feature.value}”` : feature.kind === 'label' ? `label “${feature.value}”` : `the word “${feature.value}”`;
}

function recommend(pattern: Pattern): Recommendation[] {
  const out: Recommendation[] = []; const name = pattern.features.map(describe).join(', ');
  const add = (suffix: string, action: string, why: string, evidenceKeys: string[], next: Recommendation['next'] = null) =>
    out.push({ id: `${pattern.id}-${suffix}`, patternId: pattern.id, action, why, evidenceKeys: sorted(evidenceKeys), requiresHumanReview: true, next });
  const indicator = (code: RootCauseIndicator['code']) => pattern.indicators.find((item) => item.code === code);
  if (pattern.basis === 'RECORDED_CAUSE') {
    add('cause', `Review the recorded cause${pattern.recordedCauses.length === 1 ? '' : 's'} ${sorted(pattern.recordedCauses.map((c) => c.issueKey)).join(', ')} and confirm whether it is resolved.`,
      'A person linked these incidents to a cause in Jira. Whether that cause is fixed is not known here.', pattern.recordedCauses.map((c) => c.incidentKey).concat(pattern.recordedCauses.map((c) => c.issueKey)));
  }
  const recurred = indicator('RECURRED_AFTER_RESOLUTION');
  if (recurred) {
    const linked = pattern.remediation.completed.length ? ` Completed remediation is linked (${pattern.remediation.completed.join(', ')}), yet incidents came back.` : ' No completed remediation work is linked.';
    add('rca', `Hold a root-cause review for incidents sharing ${name}, and link the remediation work to them.`, `${recurred.explanation}${linked}`, recurred.issueKeys);
  }
  if (pattern.remediation.open.length) add('finish', `Finish the linked remediation work ${pattern.remediation.open.join(', ')}, or record why it can wait.`, 'Remediation linked to these incidents is still open.', pattern.remediation.open);
  const notFixed = indicator('CLOSED_WITHOUT_FIX');
  if (notFixed && pattern.occurrences >= RECURRENCE_LIMITS.minOccurrences) add('diagnose', `Add diagnostics before the next occurrence: ${notFixed.explanation}`, 'Incidents closed without a fix give no evidence the cause was removed.', notFixed.issueKeys);
  if (pattern.level !== 'LOW') {
    add('release', 'Before a release that touches this area, challenge the release decision in the War Room and record this risk with the decision.',
      `The pattern is ${pattern.level}. The release analysis does not model incidents, so this is a separate check for a person to make.`, pattern.incidentKeys.slice(-3),
      { label: 'Open Decision intelligence and War Room', target: 'decision-lab', view: 'intelligence' });
  }
  return out;
}

/** Analyses incident recurrence. Pure and deterministic: no clock, network or storage is read except the input. */
export function analyseRecurrence(input: RecurrenceInput): RecurrenceResult {
  const prepared = prepare(input); const { invalid, outside, windowDays, asOf } = prepared;
  // An incident closed as a duplicate is the same event reported twice: counting it would invent a recurrence.
  const kept = prepared.kept.filter((incident) => !DUPLICATE.test(incident.resolution ?? ''));
  const duplicates = prepared.kept.length - kept.length;
  const incidentTypes = new Set((input.incidentTypes ?? []).map((t) => clean(t, 60).toLowerCase()).filter(Boolean));
  const historyDays = kept.length ? day(kept[kept.length - 1].created) - day(kept[0].created) : 0;
  const limitations: string[] = [];
  if (input.source === 'synthetic') limitations.push('These incidents are synthetic. Nothing here comes from Jira.');
  if (input.retrieval?.state === 'partial') limitations.push(`Only the most recent ${input.retrieval.read} incidents were read (the cap is ${input.retrieval.cap}). Older incidents are not counted.`);
  if (duplicates) limitations.push(`${duplicates} incident${duplicates === 1 ? ' was' : 's were'} closed as duplicates and not counted again.`);
  if (invalid) limitations.push(`${invalid} record${invalid === 1 ? ' was' : 's were'} malformed or repeated and not counted.`);
  limitations.push('Only incidents you can see in Jira are counted, and only fields people filled in. Missing components, labels or links make patterns harder to find, not absent.');
  const counted = { incidents: kept.length, excludedOutsideWindow: outside, excludedInvalid: invalid, excludedDuplicates: duplicates, historyDays, windowDays };
  const base = { algorithmVersion: RECURRENCE_VERSION, source: input.source, limitations, counted, rules: Object.values(LEVEL_RULES),
    causationNote: 'Shared components, labels and words show correlation only. A cause is shown only where a person recorded a causal link in Jira, and it remains their statement.' } as const;

  let abstention: string | null = null;
  if (!Number.isFinite(asOf)) abstention = 'The analysis has no readable clock.';
  else if (kept.length < RECURRENCE_LIMITS.minIncidents) abstention = `Only ${kept.length} incident${kept.length === 1 ? '' : 's'} in the last ${windowDays} days. At least ${RECURRENCE_LIMITS.minIncidents} are needed to look for recurrence.`;
  else if (historyDays < RECURRENCE_LIMITS.minHistoryDays) abstention = `The incidents span ${historyDays} days. At least ${RECURRENCE_LIMITS.minHistoryDays} days of history are needed to tell recurrence from one burst.`;
  if (abstention) return seal({ ...base, state: 'ABSTAINED', abstention, patterns: [], similar: { to: null, incidents: [] }, recommendations: [] }, input);

  // Patterns: one per feature present in enough incidents. Features with exactly the same incidents are merged, so one
  // underlying group is reported once. Structured features (components, labels) rank before words.
  const byFeature = new Map<string, { feature: Feature; members: IncidentRecord[] }>();
  // A word found in more than half of the incidents distinguishes nothing (like "event" in every summary): it is treated
  // as a stop word for this history, so it can form neither a pattern nor a similarity.
  const raw = new Map(kept.map((incident) => [incident.key, features(incident)]));
  const frequency = new Map<string, number>();
  for (const list of raw.values()) for (const feature of list) if (feature.kind === 'word') frequency.set(feature.value, (frequency.get(feature.value) ?? 0) + 1);
  const common = new Set([...frequency].filter(([, count]) => count > kept.length / 2).map(([word]) => word));
  const featureCache = new Map([...raw].map(([key, list]) => [key, list.filter((feature) => feature.kind !== 'word' || !common.has(feature.value))]));
  if (common.size) limitations.push(`${common.size} word${common.size === 1 ? '' : 's'} found in most summaries ${common.size === 1 ? 'was' : 'were'} ignored, because ${common.size === 1 ? 'it tells' : 'they tell'} incidents apart from nothing: ${[...common].sort().slice(0, 5).join(', ')}.`);
  for (const incident of kept) for (const feature of featureCache.get(incident.key)!) {
    const entry = byFeature.get(featureId(feature)) ?? { feature, members: [] }; entry.members.push(incident); byFeature.set(featureId(feature), entry);
  }
  const groups = new Map<string, { features: Feature[]; members: IncidentRecord[] }>();
  for (const { feature, members } of [...byFeature.values()].filter((entry) => entry.members.length >= RECURRENCE_LIMITS.minOccurrences)) {
    const signature = members.map((m) => m.key).join(',');
    const group = groups.get(signature) ?? { features: [], members }; group.features.push(feature); groups.set(signature, group);
  }
  const rank = (group: { features: Feature[] }) => group.features.some((f) => f.kind !== 'word') ? 0 : 1;
  // A group found only through summary words, whose incidents all belong to a component or label group, adds noise and no
  // new information: it is dropped in favour of the structured group that already contains it.
  const structured = [...groups.values()].filter((group) => rank(group) === 0).map((group) => new Set(group.members.map((m) => m.key)));
  for (const [signature, group] of groups) {
    if (rank(group) === 1 && structured.some((set) => group.members.every((m) => set.has(m.key)))) groups.delete(signature);
  }
  const context = { asOf, windowDays, incidentTypes, keys: new Set(kept.map((k) => k.key)) };
  const levelOrder: Record<RecurrenceLevel, number> = { HIGH: 0, MODERATE: 1, LOW: 2 };
  const patterns = [...groups.values()]
    .map((group) => ({ ...group, features: group.features.sort((a, b) => featureId(a).localeCompare(featureId(b))) }))
    .map((group) => analysePattern(`pattern-${sha256Hex(group.features.map(featureId).join('|')).slice(0, 8)}`, group.features, group.members, context))
    .sort((a, b) => levelOrder[a.level] - levelOrder[b.level] || rank(a) - rank(b) || b.recurredAfterResolution - a.recurredAfterResolution || b.occurrences - a.occurrences || a.id.localeCompare(b.id))
    .slice(0, RECURRENCE_LIMITS.patterns);

  // Similar incidents, for the most recent open incident (or the most recent one when none is open).
  const target = [...kept].reverse().find((m) => m.statusCategory !== 'done') ?? kept[kept.length - 1];
  const similar = kept.filter((m) => m.key !== target.key)
    .map((m) => ({ key: m.key, ...similarity(featureCache.get(target.key)!, featureCache.get(m.key)!) }))
    .filter((m) => m.score >= RECURRENCE_LIMITS.minSimilarity)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key)).slice(0, RECURRENCE_LIMITS.similar);

  const recommendations = patterns.filter((p) => p.level !== 'LOW' || p.basis === 'RECORDED_CAUSE').flatMap(recommend);
  return seal({ ...base, state: patterns.length ? 'ANALYSED' : 'NO_REPEATED_PATTERN', abstention: null, patterns,
    similar: { to: target.key, incidents: similar }, recommendations }, input);
}

/** The digest binds the result to the exact normalised input, so a replay can show it was not edited. */
function seal(result: Omit<RecurrenceResult, 'digest'>, input: RecurrenceInput): RecurrenceResult {
  return { ...result, digest: sha256Hex(canonical({ input: inputForDigest(input), result })) };
}
function inputForDigest(input: RecurrenceInput) {
  const { kept } = prepare(input);
  return { source: input.source, asOf: input.asOf, windowDays: input.windowDays, incidentTypes: sorted((input.incidentTypes ?? []).map((t) => clean(t, 60))), incidents: kept };
}

/** Recomputes the analysis from the same input and says whether the given result is exactly what it produces. */
export function replayRecurrence(input: RecurrenceInput, result: RecurrenceResult): { matches: boolean; expected: string; found: string } {
  const again = analyseRecurrence(input);
  return { matches: again.digest === result.digest && canonical(again) === canonical(result), expected: again.digest, found: result.digest };
}

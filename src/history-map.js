/**
 * Turn raw Jira search results into the history format the engine reads.
 *
 * Plain functions with no Forge import, so each rule can be tested alone. Text
 * from Jira is never interpreted: only IDs, keys, numbers and dates are used.
 */
import { jiraBlockingEdge } from './quant/runtime/engine.js';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,49}-[1-9][0-9]{0,9}$/;
const CATEGORIES = new Set(['new', 'indeterminate', 'done']);
const text = (value) => (typeof value === 'string' && value.length > 0 && value.length <= 100 ? value : null);
const time = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null);
const days = (value) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0 ? null : Number(value) / 28_800);

/** Status ID to category. A status missing here was deleted, so it stays unknown. */
export function mapStatuses(statuses) {
  if (!Array.isArray(statuses)) return null;
  return new Map(statuses.filter((item) => text(String(item?.id ?? '')) && CATEGORIES.has(item?.statusCategory?.key)).map((item) => [String(item.id), item.statusCategory.key]));
}

/** Returns null when the record is malformed. The caller decides what that means. */
export function mapHistoryIssue(raw, categories) {
  const fields = raw?.fields; const created = time(fields?.created); const changelog = raw?.changelog;
  if (!ISSUE_KEY.test(raw?.key ?? '') || !fields || !created || !Array.isArray(changelog?.histories) || !Number.isSafeInteger(changelog.total)) return null;
  // Jira returns the newest changes first, and at most 40 of them in a search.
  const ordered = changelog.histories.map((entry, position) => ({ at: time(entry?.created), items: Array.isArray(entry?.items) ? entry.items : [], position }))
    .sort((a, b) => Date.parse(a.at ?? 0) - Date.parse(b.at ?? 0) || b.position - a.position);
  const issue = {
    key: raw.key, created, category: CATEGORIES.has(fields.status?.statusCategory?.key) ? fields.status.statusCategory.key : 'unknown',
    estimateDays: days(fields.timeoriginalestimate),
    historyComplete: changelog.total === changelog.histories.length && ordered.every((entry) => entry.at !== null),
    statusEvents: [], estimateEvents: [], versionEvents: [], linkEvents: [], blocks: [], blockedBy: [], finishedBlockers: [],
    versions: (Array.isArray(fields.fixVersions) ? fields.fixVersions : []).map((version) => text(String(version?.id ?? ''))).filter(Boolean),
  };
  for (const { at, items } of ordered) {
    if (!at) continue;
    for (const item of items) {
      const from = item?.from == null ? null : text(String(item.from)); const to = item?.to == null ? null : text(String(item.to));
      if (item?.fieldId === 'status' && from && to) issue.statusEvents.push({ at, fromId: from, toId: to, from: categories.get(from) ?? 'unknown', to: categories.get(to) ?? 'unknown' });
      else if (item?.fieldId === 'timeoriginalestimate') issue.estimateEvents.push({ at, from: days(item.from) });
      else if (item?.fieldId === 'fixVersions') issue.versionEvents.push({ at, added: to, removed: from });
      // A link entry has no field ID. It names the other issue by key.
      else if (item?.field === 'Link') issue.linkEvents.push({ at, added: to && ISSUE_KEY.test(to) ? to : null, removed: from && ISSUE_KEY.test(from) ? from : null });
    }
  }
  for (const link of Array.isArray(fields.issuelinks) ? fields.issuelinks : []) {
    const other = link?.outwardIssue ?? link?.inwardIssue;
    if (typeof link?.type?.name !== 'string' || !ISSUE_KEY.test(other?.key ?? '')) return null;
    const edge = jiraBlockingEdge(raw.key, other.key, link.type.name, link.outwardIssue ? 'outward' : 'inward');
    if (!edge) continue;
    issue[edge.predecessor === raw.key ? 'blocks' : 'blockedBy'].push(other.key);
    // Jira sends the linked issue's status when this user may see it. Only an explicit
    // "done" counts as finished. A missing status stays unknown.
    if (edge.successor === raw.key && other.fields?.status?.statusCategory?.key === 'done') issue.finishedBlockers.push(other.key);
  }
  return issue;
}

/** Released versions with a usable date. */
export function mapReleases(versions) {
  return (Array.isArray(versions) ? versions : []).filter((item) => item?.released === true && text(String(item?.id ?? '')) && /^\d{4}-\d{2}-\d{2}$/.test(item?.releaseDate ?? ''))
    .map((item) => ({ id: String(item.id), name: String(item.name ?? item.id).slice(0, 100), releaseDate: item.releaseDate, released: true }));
}

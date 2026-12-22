import { useState, type FormEvent } from 'react';
import { jiraApi } from '../lib/api';
import { createLiveConfluenceAdapter } from './atlassian-native-adapter';

// The same bounds the server enforces. The server checks again; these only save a round trip.
const DIGITS = /^\d{1,20}$/;
const MAX_SPACES = 25;
const MAX_AGE_HOURS = 168;

type Evidence = { pageId: string; spaceId: string; title: string; pageVersion: number; updatedAt: string; contentSha256: string; fetchedAt: string };
type Outcome = { ok: true; evidence: Evidence } | { ok: false; code: string; message: string };

/** Splits a typed list of space IDs. Returns the IDs, or a reason they cannot be sent. */
export function parseSpaceIds(text: string): { ids: string[] } | { error: string } {
  const ids = [...new Set(text.split(/[\s,]+/).filter(Boolean))];
  if (ids.length === 0) return { error: 'Enter at least one Confluence space ID.' };
  if (ids.length > MAX_SPACES) return { error: `Enter at most ${MAX_SPACES} space IDs.` };
  const bad = ids.find((id) => !DIGITS.test(id));
  if (bad) return { error: `"${bad.slice(0, 24)}" is not a space ID. Space IDs are numbers (up to 20 digits); space keys are not accepted.` };
  return { ids };
}

/**
 * Reads one Confluence page through the existing readConfluenceReleaseEvidence resolver, on request only.
 * The server reads as the current user (api.asUser), within a 64 KiB / 5 s bound, hashes the body and
 * returns only metadata and the SHA-256 digest. Nothing is stored and the page body never reaches this page.
 */
export function ConfluenceEvidencePanel({ api = jiraApi }: { api?: Pick<typeof jiraApi, 'readConfluenceReleaseEvidence'> }) {
  const [pageId, setPageId] = useState('');
  const [spaces, setSpaces] = useState('');
  const [maxAge, setMaxAge] = useState('168');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblem(''); setOutcome(null);
    const page = pageId.trim();
    if (!DIGITS.test(page)) { setProblem('The page ID is a number of up to 20 digits, as in …/pages/123456/… in the page address.'); return; }
    const parsed = parseSpaceIds(spaces);
    if ('error' in parsed) { setProblem(parsed.error); return; }
    const hours = Number(maxAge);
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_AGE_HOURS) { setProblem(`Maximum age is a whole number of hours from 1 to ${MAX_AGE_HOURS}.`); return; }
    setBusy(true);
    try {
      const adapter = createLiveConfluenceAdapter((input) => api.readConfluenceReleaseEvidence(input) as never);
      const read = await adapter.fetchPageEvidence({ pageId: page, allowedSpaceIds: parsed.ids, maxAgeHours: hours });
      setOutcome(read.ok ? { ok: true, evidence: read.data as unknown as Evidence } : { ok: false, code: read.code, message: read.message });
    } catch {
      setOutcome({ ok: false, code: 'CONFLUENCE_UNAVAILABLE', message: 'The request did not complete.' });
    } finally { setBusy(false); }
  };

  return <section className="confluence-evidence" data-testid="confluence-evidence-panel" aria-labelledby="confluence-evidence-title">
    <h3 id="confluence-evidence-title">Read Confluence release evidence</h3>
    <p>Reads one page you can already see, as you, and only when you ask. TeamGuard keeps the page&apos;s version, date and a SHA-256 digest of its body; the body itself is discarded and nothing is saved.</p>
    <form className="governance-actions confluence-form" onSubmit={(event) => void submit(event)} noValidate>
      <label>Page ID <input inputMode="numeric" autoComplete="off" value={pageId} onChange={(event) => setPageId(event.target.value)} placeholder="123456" maxLength={20} /></label>
      <label>Allowed space IDs <input inputMode="numeric" autoComplete="off" value={spaces} onChange={(event) => setSpaces(event.target.value)} placeholder="98765, 43210" /></label>
      <label>Maximum age (hours) <input type="number" min={1} max={MAX_AGE_HOURS} step={1} value={maxAge} onChange={(event) => setMaxAge(event.target.value)} /></label>
      <button type="submit" className="button button-small" disabled={busy}>{busy ? 'Reading…' : 'Read page evidence'}</button>
    </form>
    {problem && <p role="alert" className="governance-blocked">{problem} Nothing was sent.</p>}
    {outcome && !outcome.ok && <div role="alert" className="governance-blocked"><strong>Not verified · no evidence recorded</strong><span><code>{outcome.code}</code> {outcome.message}</span></div>}
    {outcome?.ok && <div role="status" className="governance-result" data-testid="confluence-evidence-result">
      <strong>Live Confluence read · read-only</strong>
      <dl className="evidence-facts">
        <dt>Page</dt><dd>{outcome.evidence.title || '(untitled)'} · ID {outcome.evidence.pageId} · version {outcome.evidence.pageVersion}</dd>
        <dt>Space ID</dt><dd>{outcome.evidence.spaceId} (in your allowlist)</dd>
        <dt>Last updated</dt><dd><time dateTime={outcome.evidence.updatedAt}>{outcome.evidence.updatedAt}</time></dd>
        <dt>Body SHA-256</dt><dd><code className="digest">{outcome.evidence.contentSha256}</code></dd>
        <dt>Read at</dt><dd><time dateTime={outcome.evidence.fetchedAt}>{outcome.evidence.fetchedAt}</time></dd>
      </dl>
      <small>Source: Confluence REST through your own account (api.asUser) on this site. Confluence permissions decided access; the space list only narrows it.</small>
    </div>}
  </section>;
}

import { useEffect, useRef, useState } from 'react';
import type { ScheduledAssuranceStatusView } from '../lib/api';

type UiError = { code: string; message: string };

function formatError(err: unknown, fallback: string): UiError {
  if (err && typeof err === 'object') {
    const rec = err as { code?: unknown; message?: unknown };
    return {
      code: typeof rec.code === 'string' && rec.code ? rec.code : 'REQUEST_FAILED',
      message: typeof rec.message === 'string' && rec.message ? rec.message : fallback,
    };
  }
  return { code: 'REQUEST_FAILED', message: err instanceof Error && err.message ? err.message : fallback };
}

/**
 * Phase D disclosure and minimal management UI for Scheduled Autonomous Continuous Assurance.
 * - Zero calls on mount, zero timers, zero polling (purely on-demand).
 * - Never trusts client-side admin flags: the server enforces global Jira ADMINISTER on disable
 *   and project browse permission on status.
 * - Preserves Zero-Copy bounded metadata display (`toPublicWatch`), existing themes, and motion tokens.
 */
export function ScheduledAssuranceStatus() {
  const mounted = useRef(true);
  const [status, setStatus] = useState<ScheduledAssuranceStatusView | null>(null);
  const [busy, setBusy] = useState<'loading' | 'disabling' | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function checkStatus() {
    if (busy) return;
    setBusy('loading');
    setError(null);
    setNotice(null);
    try {
      const { jiraApi } = await import('../lib/api');
      const res = await jiraApi.getScheduledAssuranceStatus();
      if (!mounted.current) return;
      if (!res.ok) {
        setError(formatError(res.error, 'Could not read scheduled assurance status.'));
        return;
      }
      setStatus(res.data);
      if (!res.data.tenantOptInEnabled) setConfirmDisable(false);
    } catch (err) {
      if (!mounted.current) return;
      setError(formatError(err, 'Could not read scheduled assurance status.'));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  async function confirmDisableOptIn() {
    if (busy) return;
    setBusy('disabling');
    setError(null);
    setNotice(null);
    try {
      const { jiraApi } = await import('../lib/api');
      const res = await jiraApi.disableScheduledAssurance();
      if (!mounted.current) return;
      if (!res.ok) {
        setError(formatError(res.error, 'Could not disable scheduled assurance.'));
        setConfirmDisable(false);
        return;
      }
      setConfirmDisable(false);
      setNotice(`Scheduled assurance opt-in disabled (revision ${res.data.revision}).`);
      const refreshed = await jiraApi.getScheduledAssuranceStatus();
      if (!mounted.current) return;
      if (!refreshed.ok) {
        setStatus((prev) => (prev ? { ...prev, tenantOptInEnabled: false, optInRevision: res.data.revision } : prev));
        setError(formatError(refreshed.error, 'Opt-in was disabled, but refreshing status failed.'));
        return;
      }
      setStatus(refreshed.data);
    } catch (err) {
      if (!mounted.current) return;
      setError(formatError(err, 'Could not disable scheduled assurance.'));
      setConfirmDisable(false);
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  return (
    <details className="help" data-testid="scheduled-assurance-status">
      <summary>Scheduled assurance (Phase D · disabled by default · sealed snapshots only)</summary>
      <p>
        <strong>Status:</strong> Hourly <code>scheduledTrigger</code> wired locally; runtime activation is <strong>OFF by default</strong> (ticks run only when the Forge environment is Development <em>and</em> the developer-set variable <code>TEAMGUARD_SCHEDULED_ASSURANCE=on</code>, plus explicit global-admin tenant opt-in). Opt-in and sealing are refused outside Development; turning it off works everywhere.
      </p>
      <p className="muted">
        <strong>Sealed-snapshot freshness vs. live drift:</strong> Unattended ticks check <strong>sealed-snapshot freshness and sealed-digest changes only</strong> (<code>liveSourceDriftChecked: false</code>). They never run <code>api.asUser()</code>, never perform unattended <code>api.asApp()</code> Jira/Confluence reads, and never claim live monitoring. Watches are sealed only from the server&apos;s own reads as the signed-in user (a Math Receipt or complete Jira history); digests sent by a page are refused. Status shows only projects you can browse.
      </p>
      <div className="receipt-actions">
        <button className="button button-small" type="button" disabled={busy !== null} onClick={checkStatus} data-testid="scheduled-assurance-check-status">
          {busy === 'loading' ? 'Checking status…' : 'Check status'}
        </button>
        {status?.tenantOptInEnabled && !confirmDisable && (
          <button className="button button-small" type="button" disabled={busy !== null} onClick={() => { setError(null); setNotice(null); setConfirmDisable(true); }} data-testid="scheduled-assurance-disable-open">
            Disable monitoring
          </button>
        )}
      </div>
      {confirmDisable && (
        <div className="callout" data-testid="scheduled-assurance-disable-confirm" style={{ marginTop: 8 }}>
          <p style={{ margin: '0 0 8px' }}>
            <strong>Disable scheduled assurance opt-in for this tenant?</strong> The server verifies global Jira administrator permission. Existing watches stay readable until TTL expiry and are not deleted.
          </p>
          <div className="receipt-actions">
            <button className="button button-small" type="button" disabled={busy !== null} onClick={confirmDisableOptIn} data-testid="scheduled-assurance-disable-confirm-btn">
              {busy === 'disabling' ? 'Disabling…' : 'Confirm disable'}
            </button>
            <button className="button button-small" type="button" disabled={busy !== null} onClick={() => setConfirmDisable(false)} data-testid="scheduled-assurance-disable-cancel-btn">
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="callout" role="alert" data-testid="scheduled-assurance-error" style={{ marginTop: 8 }}>
          <strong>{error.code}:</strong> {error.message}
        </p>
      )}
      {notice && (
        <p className="muted" data-testid="scheduled-assurance-notice" style={{ marginTop: 8 }}>
          {notice}
        </p>
      )}
      {status && (
        <div data-testid="scheduled-assurance-live-status" style={{ marginTop: 8 }}>
          <p style={{ margin: '0 0 6px' }}>
            <strong>Platform gate:</strong> {status.platformEnabled ? 'ON' : 'OFF'} ·{' '}
            <strong>Tenant opt-in:</strong> {status.tenantOptInEnabled ? 'ON' : 'OFF'} (revision {status.optInRevision}) ·{' '}
            <strong>Lease active:</strong> {status.leaseActive ? 'Yes' : 'No'} ·{' '}
            <strong>Execution authorized:</strong> {status.executionAuthorized ? 'Yes' : 'No'}
          </p>
          <p className="muted" style={{ margin: '0 0 6px' }}>
            <strong>Projects:</strong> {status.allowedProjectKeys.length > 0 ? status.allowedProjectKeys.join(', ') : 'none'}
            {status.withheldProjectKeyCount > 0 ? ` (${status.withheldProjectKeyCount} withheld)` : ''} ·{' '}
            <strong>Mode:</strong> <code>{status.monitoringMode}</code> ·{' '}
            <strong>Live drift checked:</strong> {status.liveSourceDriftChecked ? 'Yes' : 'No'} ·{' '}
            <strong>Watches:</strong> {status.watchCount}
            {status.withheldWatchCount > 0 ? ` (${status.withheldWatchCount} withheld)` : ''}
          </p>
          {status.watches.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>No visible watches retained for this tenant.</p>
          ) : (
            <ul data-testid="scheduled-assurance-watch-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {status.watches.map((w) => (
                <li key={w.watchId} data-testid={`scheduled-assurance-watch-${w.watchId}`} style={{ border: '1px solid var(--border, currentColor)', borderRadius: 6, padding: '6px 8px', overflowWrap: 'anywhere' }}>
                  <div>
                    <strong>{w.projectKey}</strong> · <code>{w.kind}</code> · <strong>{w.state}</strong> · gen {w.generation}
                  </div>
                  <div className="muted">
                    Watch <code>{w.watchId}</code> · Freshness: <strong>{w.freshnessStatus}</strong> · Sealed drift: {w.sealedDriftStatus}
                    {w.driftCodes.length > 0 ? <> · Codes: <code>{w.driftCodes.join(', ')}</code></> : null}
                  </div>
                  <div className="muted">
                    Digest: <code title={w.sealedDigest}>{w.sealedDigest.slice(0, 12)}…</code>
                    {w.lastCheckedAt ? ` · Checked: ${w.lastCheckedAt}` : ''}
                    {w.consecutiveFailures > 0 ? ` · Failures: ${w.consecutiveFailures}` : ''}
                  </div>
                  {w.reasons[0] && <div className="muted">{w.reasons[0]}</div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="muted" style={{ marginTop: 8 }}>
        Dedicated KVS namespaces: <code>assurance-optin:</code>, <code>assurance-watch:</code>, <code>assurance-latest:</code>, <code>assurance-lease:</code>, <code>assurance-cancel:</code> (separate from locked <code>governance</code>). Bounds: ≤5 projects/tenant · ≤50 watches/tenant · ≤10/batch · persistent lease = 1 concurrent tick/tenant · 1 h interval · 168 h max age · 1–30 s backoff · fail-closed pause at 3 failures · 1,000-iteration runs · execution never authorized.
      </p>
    </details>
  );
}

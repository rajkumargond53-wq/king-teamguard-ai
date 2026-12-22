import { ASSURANCE_LIMITS, type WatchSnapshot } from './continuous-assurance';
import { ScheduledAssuranceStatus } from './ScheduledAssuranceStatus';
import type { AssuranceRecheck } from './useAssuranceRecheck';

const LABEL: Record<WatchSnapshot['state'], string> = {
  pending: 'not yet rechecked', current: 'still current', withdrawn: 'withdrawn', backoff: 'waiting before another attempt',
  exhausted: 'stopped after repeated failures', cancelled: 'cancelled', error: 'error',
};

/**
 * Read-only, on-demand recheck of the receipt behind the current assessment. Scheduled monitoring and background
 * jobs remain disabled; nothing polls or starts by itself. The buttons only re-run the existing read-only checks.
 */
export function ContinuousAssuranceStatus({ recheck, disabled = false }: { recheck?: AssuranceRecheck | null; disabled?: boolean }) {
  const snap = recheck?.snapshot ?? null;
  const retryIn = snap?.state === 'backoff' ? Math.max(0, Math.ceil((snap.nextRetryAtMs - Date.now()) / 1000)) : 0;
  return <details className="help" data-testid="continuous-assurance-status">
    <summary>Continuous assurance (scheduled monitoring disabled)</summary>
    <p>
      <strong>Scheduled monitoring:</strong> Disabled (on-demand local checks only; requires separate manifest trigger and approval).{' '}
      <strong>Background jobs:</strong> Not requested ({ASSURANCE_LIMITS.backgroundJobsRequested ? 'requested' : 'disabled'}).{' '}
      <strong>Execution authority:</strong> Never authorized.
    </p>
    {recheck && <>
      <p data-testid="assurance-state">
        <strong>Receipt recheck:</strong> {snap ? LABEL[snap.state] : recheck.ready ? 'ready on request' : 'available after an assessment'}.
        {snap && snap.reasons[0] ? ` ${snap.reasons[0]}` : ''}
        {snap?.state === 'backoff' ? ` Next attempt in about ${retryIn} s.` : ''}
        {snap && snap.consecutiveFailures > 0 ? ` Failed attempts: ${snap.consecutiveFailures} of ${ASSURANCE_LIMITS.maxConsecutiveFailures}.` : ''}
      </p>
      <div className="receipt-actions">
        <button className="button button-small" type="button" disabled={disabled || !recheck.ready || recheck.checking} onClick={recheck.recheck}>Recheck receipt now</button>
        {recheck.checking && <button className="button button-small" type="button" onClick={recheck.cancel}>Cancel recheck</button>}
        {snap?.state === 'exhausted' && <button className="button button-small" type="button" onClick={recheck.reset}>Clear failures</button>}
      </div>
    </>}
    <p className="muted">
      Bounds: {ASSURANCE_LIMITS.maxWatchesPerTenant} watches/tenant · {ASSURANCE_LIMITS.maxTenants} tenants · {ASSURANCE_LIMITS.maxBatchSize}/batch ·{' '}
      {ASSURANCE_LIMITS.maxConsecutiveFailures} attempts max · {ASSURANCE_LIMITS.baseBackoffMs / 1000}–{ASSURANCE_LIMITS.maxBackoffMs / 1000} s backoff ·{' '}
      {ASSURANCE_LIMITS.maxSnapshotAgeHours} h max snapshot age · fail-closed withdrawal. A recheck makes at most two existing read-only calls.
    </p>
    <ScheduledAssuranceStatus />
  </details>;
}

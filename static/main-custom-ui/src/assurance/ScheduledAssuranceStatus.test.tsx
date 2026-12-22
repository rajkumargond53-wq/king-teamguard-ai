// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledAssuranceStatusView } from '../lib/api';

const getScheduledAssuranceStatus = vi.fn();
const disableScheduledAssurance = vi.fn();

vi.mock('../lib/api', () => ({
  jiraApi: {
    getScheduledAssuranceStatus: (...args: unknown[]) => getScheduledAssuranceStatus(...args),
    disableScheduledAssurance: (...args: unknown[]) => disableScheduledAssurance(...args),
  },
}));

import { ScheduledAssuranceStatus } from './ScheduledAssuranceStatus';

function makeStatus(overrides: Partial<ScheduledAssuranceStatusView> = {}): ScheduledAssuranceStatusView {
  return {
    version: 'king-scheduled-assurance.2.0.0',
    platformEnabled: false,
    codeDefaultEnabled: false,
    tenantOptInEnabled: true,
    optInRevision: 1,
    allowedProjectKeys: ['TGEXEC'],
    withheldProjectKeyCount: 0,
    monitoringMode: 'sealed-snapshot-only',
    liveSourceDriftChecked: false,
    honestyNotice: 'Scheduled monitoring checks sealed-snapshot freshness and sealed-digest changes only.',
    leaseActive: false,
    watchCount: 2,
    withheldWatchCount: 0,
    executionAuthorized: false,
    watches: [
      {
        watchId: 'watch-a-stale',
        tenantId: 'tenant-1',
        projectKey: 'TGEXEC',
        kind: 'receipt',
        sealedDigest: 'a'.repeat(64),
        state: 'withdrawn',
        monitoringMode: 'sealed-snapshot-only',
        freshnessStatus: 'stale',
        sealedDriftStatus: 'not-evaluated',
        liveSourceDriftChecked: false,
        recommendationUsable: false,
        executionAuthorized: false,
        driftCodes: ['STALE_BASELINE'],
        reasons: ['Baseline sealed snapshot exceeded maxAgeHours (sealed-snapshot-only; live Jira/Confluence not queried)'],
        consecutiveFailures: 0,
        nextRetryAtMs: 0,
        lastCheckedAt: '2026-12-21T02:53:44.373Z',
        generation: 1,
      },
      {
        watchId: 'watch-b-cancelled',
        tenantId: 'tenant-1',
        projectKey: 'TGEXEC',
        kind: 'receipt',
        sealedDigest: 'b'.repeat(64),
        state: 'cancelled',
        monitoringMode: 'sealed-snapshot-only',
        freshnessStatus: 'unchecked',
        sealedDriftStatus: 'not-evaluated',
        liveSourceDriftChecked: false,
        recommendationUsable: false,
        executionAuthorized: false,
        driftCodes: [],
        reasons: ['Cancelled by tenant user; concurrent tick updates with older generation are dropped.'],
        consecutiveFailures: 0,
        nextRetryAtMs: 0,
        lastCheckedAt: null,
        generation: 2,
      },
    ],
    ...overrides,
  };
}

describe('ScheduledAssuranceStatus UI controls', () => {
  beforeEach(() => {
    getScheduledAssuranceStatus.mockReset();
    disableScheduledAssurance.mockReset();
  });
  afterEach(cleanup);

  it('makes zero resolver calls on mount and displays watches, freshness, cancellation, and withheld counts on check', async () => {
    getScheduledAssuranceStatus.mockResolvedValue({
      ok: true,
      data: makeStatus({ withheldProjectKeyCount: 1, withheldWatchCount: 1 }),
    });

    render(<ScheduledAssuranceStatus />);
    expect(getScheduledAssuranceStatus).not.toHaveBeenCalled();
    expect(disableScheduledAssurance).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('scheduled-assurance-check-status'));

    await waitFor(() => expect(screen.getByTestId('scheduled-assurance-live-status')).toBeInTheDocument());
    expect(getScheduledAssuranceStatus).toHaveBeenCalledTimes(1);

    const status = screen.getByTestId('scheduled-assurance-live-status');
    expect(status).toHaveTextContent('Platform gate: OFF');
    expect(status).toHaveTextContent('Tenant opt-in: ON (revision 1)');
    expect(status).toHaveTextContent('Lease active: No');
    expect(status).toHaveTextContent('TGEXEC (1 withheld)');
    expect(status).toHaveTextContent('Watches: 2 (1 withheld)');

    const watchA = screen.getByTestId('scheduled-assurance-watch-watch-a-stale');
    expect(watchA).toHaveTextContent('withdrawn');
    expect(watchA).toHaveTextContent('stale');
    expect(watchA).toHaveTextContent('STALE_BASELINE');
    expect(watchA).toHaveTextContent('gen 1');

    const watchB = screen.getByTestId('scheduled-assurance-watch-watch-b-cancelled');
    expect(watchB).toHaveTextContent('cancelled');
    expect(watchB).toHaveTextContent('gen 2');
  });

  it('requires confirmation before disabling and refreshes both platform and tenant OFF status after disable', async () => {
    getScheduledAssuranceStatus
      .mockResolvedValueOnce({ ok: true, data: makeStatus() })
      .mockResolvedValueOnce({ ok: true, data: makeStatus({ tenantOptInEnabled: false, optInRevision: 2 }) });
    disableScheduledAssurance.mockResolvedValue({
      ok: true,
      data: {
        tenantId: 'tenant-1',
        enabled: false,
        allowedProjectKeys: ['TGEXEC'],
        intervalMinutes: 60,
        maxAgeHours: 0.05,
        revision: 2,
        updatedAt: '2026-12-21T03:20:00.000Z',
        executionAuthorized: false,
      },
    });

    render(<ScheduledAssuranceStatus />);
    fireEvent.click(screen.getByTestId('scheduled-assurance-check-status'));
    await waitFor(() => expect(screen.getByTestId('scheduled-assurance-disable-open')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('scheduled-assurance-disable-open'));
    expect(screen.getByTestId('scheduled-assurance-disable-confirm')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('scheduled-assurance-disable-cancel-btn'));
    expect(screen.queryByTestId('scheduled-assurance-disable-confirm')).not.toBeInTheDocument();
    expect(disableScheduledAssurance).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('scheduled-assurance-disable-open'));
    fireEvent.click(screen.getByTestId('scheduled-assurance-disable-confirm-btn'));

    await waitFor(() => expect(screen.getByTestId('scheduled-assurance-notice')).toHaveTextContent('revision 2'));
    expect(disableScheduledAssurance).toHaveBeenCalledTimes(1);
    expect(getScheduledAssuranceStatus).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('scheduled-assurance-live-status')).toHaveTextContent('Platform gate: OFF');
    expect(screen.getByTestId('scheduled-assurance-live-status')).toHaveTextContent('Tenant opt-in: OFF (revision 2)');
    expect(screen.queryByTestId('scheduled-assurance-disable-open')).not.toBeInTheDocument();
  });

  it('surfaces actual server authorization errors on disable without trusting client-side flags', async () => {
    getScheduledAssuranceStatus.mockResolvedValue({ ok: true, data: makeStatus() });
    disableScheduledAssurance.mockResolvedValue({
      ok: false,
      error: {
        code: 'GLOBAL_ADMIN_REQUIRED',
        message: 'Only a server-verified global Jira administrator may disable scheduled assurance.',
        status: 403,
        retryable: false,
      },
    });

    render(<ScheduledAssuranceStatus />);
    fireEvent.click(screen.getByTestId('scheduled-assurance-check-status'));
    await waitFor(() => expect(screen.getByTestId('scheduled-assurance-disable-open')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('scheduled-assurance-disable-open'));
    fireEvent.click(screen.getByTestId('scheduled-assurance-disable-confirm-btn'));

    await waitFor(() => expect(screen.getByTestId('scheduled-assurance-error')).toBeInTheDocument());
    expect(screen.getByTestId('scheduled-assurance-error')).toHaveTextContent('GLOBAL_ADMIN_REQUIRED');
    expect(screen.getByTestId('scheduled-assurance-error')).toHaveTextContent('global Jira administrator');
    expect(screen.getByTestId('scheduled-assurance-live-status')).toHaveTextContent('Tenant opt-in: ON (revision 1)');
  });

  it('displays actual server errors when checking status fails', async () => {
    getScheduledAssuranceStatus.mockResolvedValue({
      ok: false,
      error: { code: 'TENANT_CONTEXT_MISSING', message: 'Missing Forge tenant context.', status: 403, retryable: false },
    });

    render(<ScheduledAssuranceStatus />);
    fireEvent.click(screen.getByTestId('scheduled-assurance-check-status'));

    await waitFor(() => expect(screen.getByTestId('scheduled-assurance-error')).toBeInTheDocument());
    expect(screen.getByTestId('scheduled-assurance-error')).toHaveTextContent('TENANT_CONTEXT_MISSING');
    expect(screen.getByTestId('scheduled-assurance-error')).toHaveTextContent('Missing Forge tenant context.');
  });
});

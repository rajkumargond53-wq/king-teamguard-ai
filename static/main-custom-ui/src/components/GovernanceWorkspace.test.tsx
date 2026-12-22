import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GovernanceView, GovernanceWorkspace } from './GovernanceWorkspace';
import { assessLease, useGovernance } from './useGovernance';
import { describeExecution } from './ExecutionStatus';

const { capabilities, getProposal, rollback, verifyMultiRoleAudit, revokeSandbox, getDispatchOwnership } = vi.hoisted(() => ({
  capabilities: vi.fn(),
  getProposal: vi.fn(),
  rollback: vi.fn(),
  verifyMultiRoleAudit: vi.fn(),
  revokeSandbox: vi.fn(),
  getDispatchOwnership: vi.fn(),
}));
vi.mock('../lib/api', () => ({ jiraApi: { governanceCapabilities: capabilities, getGovernanceProposal: getProposal, rollbackGovernanceProposal: rollback, verifyMultiRoleAuditLedger: verifyMultiRoleAudit, revokeGovernanceSandboxExecution: revokeSandbox, getGovernanceDispatchOwnership: getDispatchOwnership } }));
const now = '2026-12-14T00:00:00.000Z';
const result = (liveExecutionEnabled: boolean) => ({ ok: true, data: {
  liveExecutionEnabled, writeScopeActive: liveExecutionEnabled, durableStorageEnabled: true,
  rollbackEnabled: liveExecutionEnabled, blockers: [], serverNow: now,
  authorizationExpiresAt: liveExecutionEnabled ? '2026-12-14T00:00:01.000Z' : null,
} });
afterEach(() => { cleanup(); vi.restoreAllMocks(); capabilities.mockReset(); getProposal.mockReset(); rollback.mockReset(); verifyMultiRoleAudit.mockReset(); revokeSandbox.mockReset(); getDispatchOwnership.mockReset(); sessionStorage.clear(); });

it('ignores a superseded authorization response after the server reports disabled', async () => {
  let resolveOld!: (value: ReturnType<typeof result>) => void;
  capabilities.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; })).mockResolvedValue(result(false));
  render(<GovernanceWorkspace />);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(screen.getByText('Live execution disabled')).toBeVisible();
  await act(async () => { resolveOld(result(true)); });
  expect(screen.getByText('Live execution disabled')).toBeVisible();
  expect(screen.queryByText(/Sandbox execution separately authorized/)).not.toBeInTheDocument();
});

it('rejects a response whose server lease elapsed in transit and recovers via a fresh status request', async () => {
  let resolve!: (value: ReturnType<typeof result>) => void;
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  capabilities.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue(result(true));
  render(<GovernanceWorkspace />);
  clock.mockReturnValue(1100);
  await act(async () => { resolve(result(true)); });
  expect(screen.getByRole('alert')).toHaveTextContent('Execution controls are disabled');
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(screen.getByText(/Sandbox execution separately authorized/)).toBeVisible();
});

it('expires an active lease without reload, then fails closed when status cannot be read', async () => {
  vi.useFakeTimers();
  try {
    capabilities.mockResolvedValueOnce(result(true)).mockRejectedValueOnce(new Error('network'));
    await act(async () => { render(<GovernanceWorkspace />); });
    expect(screen.getByText(/Sandbox execution separately authorized/)).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(screen.queryByText(/Sandbox execution separately authorized/)).not.toBeInTheDocument();
    expect(screen.getByText(/Execution controls are disabled/)).toBeVisible();
    expect(screen.getByText('GOVERNANCE_STATUS_UNAVAILABLE')).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it('reopens the last tenant-and-user scoped proposal after reload and requires fresh partial rollback confirmation', async () => {
  const id = 'e4b72b28-4345-4a3c-903e-a996ef9dbce7';
  const namespace = 'a'.repeat(64);
  const status = result(true);
  capabilities.mockResolvedValue({ ...status, data: { ...status.data, recoveryNamespace: namespace, authorizationExpiresAt: '2026-12-14T00:01:00.000Z' } });
  const record = { status: 'PARTIAL', rollbackEligible: true, decisionDigest: 'b'.repeat(64),
    envelope: { decisionId: id, approvalMode: 'dual', changes: [{ issueKey: 'TGEXEC-8' }] }, approvals: [{}, {}] };
  getProposal.mockResolvedValue({ ok: true, data: record });
  sessionStorage.setItem('teamguard:governance:proposal:' + 'f'.repeat(64), '59a2ef7b-e58c-4877-96b0-294733e78940');
  await act(async () => { render(<GovernanceWorkspace />); });
  expect(getProposal).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Proposal ID'), { target: { value: id } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reopen proposal' })); });
  expect(sessionStorage.getItem('teamguard:governance:proposal:' + namespace)).toBe(id);
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm rollback/ }));
  expect(screen.getByRole('button', { name: 'Safely roll back annotation' })).toBeEnabled();
  cleanup();
  await act(async () => { render(<GovernanceWorkspace />); });
  expect(getProposal.mock.calls).toEqual([[id], [id]]);
  expect(screen.getByText('PARTIAL')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Safely roll back annotation' })).toBeDisabled();
  expect(rollback).not.toHaveBeenCalled();
});

it('withdraws consent on leaving the module and drops the proposal and authorization on a project switch', async () => {
  const id = 'e4b72b28-4345-4a3c-903e-a996ef9dbce7';
  const status = result(true);
  const live = { ...status, data: { ...status.data, authorizationExpiresAt: '2026-12-14T00:01:00.000Z' } };
  capabilities.mockResolvedValue(live);
  getProposal.mockResolvedValue({ ok: true, data: { status: 'APPROVED', decisionDigest: 'b'.repeat(64), envelope: { decisionId: id, changes: [{ issueKey: 'TGEXEC-8' }] }, approvals: [{}] } });
  function Shell({ project, open }: { project: string; open: boolean }) {
    const governance = useGovernance(project);
    return open ? <GovernanceView governance={governance} /> : null;
  }
  const view = render(<Shell project="" open />);
  await act(async () => { view.rerender(<Shell project="CLSD" open />); });
  expect(capabilities).toHaveBeenCalledTimes(1); // The first automatic selection is not a switch.
  fireEvent.change(screen.getByLabelText('Proposal ID'), { target: { value: id } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reopen proposal' })); });
  const consent = () => screen.getByRole('checkbox', { name: /I confirm the exact before\/after/ });
  const execute = () => screen.getByRole('button', { name: 'Execute approved annotation' });
  fireEvent.click(consent());
  expect(execute()).toBeEnabled();

  view.rerender(<Shell project="CLSD" open={false} />);
  view.rerender(<Shell project="CLSD" open />);
  expect(consent()).not.toBeChecked();
  expect(execute()).toBeDisabled();

  fireEvent.click(consent());
  let finish!: (value: typeof live) => void;
  capabilities.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  view.rerender(<Shell project="KTG" open />);
  expect(screen.queryByText(/Sandbox execution separately authorized/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Execute approved annotation' })).not.toBeInTheDocument();
  await act(async () => { finish(live); });
  expect(screen.queryByText('APPROVED')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Proposal ID')).toHaveValue(id);
});

it('does not show a reply that arrives after a context switch, and keeps its proposal ID reachable', async () => {
  const id = '22222222-2222-4222-8222-222222222222';
  capabilities.mockResolvedValue({ ok: true, data: { ...result(false).data, recoveryNamespace: 'c'.repeat(64) } });
  let answer!: (value: unknown) => void;
  const { result: hook, rerender } = renderHook(({ context }) => useGovernance(context), { initialProps: { context: 'ATLAS' } });
  await act(async () => {});
  const shown = vi.fn();
  let pending!: Promise<void>;
  act(() => { pending = hook.current.perform('Creating proposal…', () => new Promise<any>((resolve) => { answer = resolve; }), shown); });
  rerender({ context: 'BETA' });
  await act(async () => { answer({ ok: true, data: { status: 'PENDING_APPROVAL', envelope: { decisionId: id } } }); await pending; });
  expect(shown).not.toHaveBeenCalled();
  expect(hook.current.proposal).toBeNull();
  expect(hook.current.proposalId).toBe(id);
});

it('counts an identity change only when a known tenant or user is replaced', async () => {
  const as = (letter: string) => ({ ok: true, data: { ...result(false).data, recoveryNamespace: letter.repeat(64) } });
  capabilities.mockResolvedValueOnce(as('a')).mockResolvedValueOnce(as('a')).mockResolvedValue(as('b'));
  const { result: hook } = renderHook(() => useGovernance('ATLAS'));
  await act(async () => {});
  await act(async () => { await hook.current.refreshCapabilities(); });
  expect(hook.current.identityEpoch).toBe(0);
  await act(async () => { await hook.current.refreshCapabilities(); });
  expect(hook.current.identityEpoch).toBe(1);
});

it('preserves MultiRoleAuditLedger state on window focus while keeping mutation controls fail-closed', async () => {
  let resolveFocusCap!: (value: unknown) => void;
  const live = { ...result(true), data: { ...result(true).data, authorizationExpiresAt: '2026-12-14T00:01:00.000Z' } };
  capabilities.mockResolvedValueOnce(live).mockImplementationOnce(() => new Promise(resolve => { resolveFocusCap = resolve; }));
  verifyMultiRoleAudit.mockResolvedValue({ ok: true, data: { chain: 'multi-role', valid: true, complete: true, sequence: 0, verifiedThrough: 0, issue: null } });

  render(<GovernanceWorkspace />);
  expect(await screen.findByText(/Sandbox execution separately authorized until/)).toBeInTheDocument();
  const auditBtn = screen.getByRole('button', { name: 'Verify multi-role audit chain' });
  const configureBtn = screen.getByRole('button', { name: 'Configure authorized sandbox' });
  const diagnosticBtn = screen.getByRole('button', { name: 'Run live storage self-check' });
  expect(configureBtn).not.toBeDisabled();

  fireEvent.click(auditBtn);
  expect(await screen.findByText('Multi-role audit: verified')).toBeInTheDocument();
  expect(screen.getByText('The ledger holds no events yet.')).toBeInTheDocument();

  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByText(/Revalidating execution status/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Verify multi-role audit chain' })).toBe(auditBtn);
  expect(screen.getByText('Multi-role audit: verified')).toBeInTheDocument();
  expect(configureBtn).toBeDisabled();
  expect(diagnosticBtn).toBeDisabled();

  await act(async () => {
    resolveFocusCap({ ok: false, error: { code: 'STATUS_FAILED', message: 'Capability read failed.', retryable: true } });
  });
  await waitFor(() => expect(screen.getByText('STATUS_FAILED')).toBeInTheDocument());
  expect(screen.getByText(/Sandbox authorization status is unknown/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Configure authorized sandbox' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Verify multi-role audit chain' })).toBe(auditBtn);
  expect(screen.getByText('Multi-role audit: verified')).toBeInTheDocument();
});

it('keeps first-click audit verification intact when focus fires concurrently with the click', async () => {
  let resolveCap!: (value: unknown) => void;
  capabilities.mockResolvedValueOnce(result(false)).mockImplementationOnce(() => new Promise(resolve => { resolveCap = resolve; }));
  verifyMultiRoleAudit.mockResolvedValue({ ok: true, data: { chain: 'multi-role', valid: true, complete: true, sequence: 0, verifiedThrough: 0, issue: null } });

  render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  const auditBtn = screen.getByRole('button', { name: 'Verify multi-role audit chain' });
  auditBtn.focus();

  act(() => {
    window.dispatchEvent(new Event('focus'));
    fireEvent.click(auditBtn);
  });
  expect(await screen.findByText('Multi-role audit: verified')).toBeInTheDocument();
  expect(screen.getByText('The ledger holds no events yet.')).toBeInTheDocument();
  expect(verifyMultiRoleAudit).toHaveBeenCalledTimes(1);
  expect(auditBtn).toHaveFocus();

  await act(async () => { resolveCap(result(false)); });
  expect(screen.getByText('Multi-role audit: verified')).toBeInTheDocument();
  expect(screen.getByText('Live execution disabled')).toBeInTheDocument();
});

it('shows the read-only governance boundary legend without showing a revoke button when no lease is active', async () => {
  capabilities.mockResolvedValueOnce(result(false));
  render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  const legend = screen.getByLabelText('Advisory versus authorized execution boundaries');
  expect(legend).toHaveTextContent('Advisory recommendation');
  expect(legend).toHaveTextContent('Recorded approval');
  expect(legend).toHaveTextContent('Authorized sandbox annotation');
  expect(legend).toHaveTextContent('verified live in Development Windows A and B');
  expect(legend).not.toHaveTextContent('hosted revoke acceptance pending');
  expect(screen.queryByRole('button', { name: /revoke/i })).not.toBeInTheDocument();
});

it('P11: requires confirmation, prevents duplicate submissions, revokes active lease, and refreshes state', async () => {
  const active = { ok: true, data: { ...result(true).data, authorizationExpiresAt: '2026-12-14T00:05:00.000Z' } };
  let finishRevoke!: (value: unknown) => void;
  capabilities.mockResolvedValueOnce(active).mockResolvedValueOnce(result(false));
  revokeSandbox.mockImplementationOnce(() => new Promise((resolve) => { finishRevoke = resolve; }));

  render(<GovernanceWorkspace />);
  expect(await screen.findByTestId('emergency-revoke-panel')).toBeVisible();
  expect(screen.getByText(/cannot guarantee cancellation of already dispatched Jira requests/i)).toBeVisible();
  const revokeBtn = screen.getByRole('button', { name: 'Revoke sandbox execution lease' });
  expect(revokeBtn).toBeDisabled();

  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm immediate revocation/i }));
  expect(revokeBtn).toBeEnabled();

  await act(async () => {
    fireEvent.click(revokeBtn);
    fireEvent.click(revokeBtn); // duplicate click must be ignored
  });
  expect(revokeSandbox).toHaveBeenCalledTimes(1);

  await act(async () => {
    finishRevoke({ ok: true, data: { projectKey: 'TGEXEC', executionAuthorized: false, revision: 3 } });
  });
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  expect(screen.getByText(/revision 3, executionAuthorized: false/i)).toBeInTheDocument();
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();
});

it('P11: displays server revocation refusal verbatim and keeps controls fail-closed', async () => {
  const active = { ok: true, data: { ...result(true).data, authorizationExpiresAt: '2026-12-14T00:05:00.000Z' } };
  capabilities.mockResolvedValueOnce(active);
  revokeSandbox.mockResolvedValueOnce({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED', message: 'Global Jira administration is required.', retryable: false } });

  render(<GovernanceWorkspace />);
  expect(await screen.findByTestId('emergency-revoke-panel')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm immediate revocation/i }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Revoke sandbox execution lease' })); });
  expect(await screen.findByText('TENANT_ADMIN_REQUIRED')).toBeVisible();
  expect(screen.getByText('Global Jira administration is required.')).toBeVisible();
});

it('P19-2: disables prohibited role-assignment and policy lifecycle controls outside Development', async () => {
  capabilities.mockResolvedValueOnce({
    ok: true,
    data: {
      ...result(false).data,
      blockers: ['Jira writes are disabled in this environment. They run only in Development, on the reserved TGEXEC sandbox.'],
    },
  });
  render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  expect(screen.getByTestId('multirole-env-disabled')).toHaveTextContent('disabled outside Development');
});

it('P11 regression: hides emergency revoke panel for historical expired authorizationExpiresAt and distinguishes expired state', async () => {
  capabilities.mockResolvedValueOnce({
    ok: true,
    data: {
      ...result(false).data,
      serverNow: '2026-12-22T07:00:00.000Z',
      authorizationExpiresAt: '2026-12-21T18:37:51.231Z',
    },
  });
  render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  expect(screen.getByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'expired');
  expect(screen.getByTestId('lease-state-notice')).toHaveTextContent(/Lease expired:.*not active/i);
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Revoke sandbox execution lease' })).not.toBeInTheDocument();
});

it('P11 regression: keeps emergency revoke available for a valid unexpired server lease even when live execution is gated off', async () => {
  const gatedActive = {
    ok: true,
    data: {
      ...result(false).data,
      serverNow: '2026-12-22T07:00:00.000Z',
      authorizationExpiresAt: '2026-12-22T07:15:00.000Z',
    },
  };
  capabilities.mockResolvedValueOnce(gatedActive).mockResolvedValueOnce({
    ok: true,
    data: { ...result(false).data, serverNow: '2026-12-22T07:01:00.000Z', authorizationExpiresAt: null },
  });
  revokeSandbox.mockResolvedValueOnce({ ok: true, data: { projectKey: 'TGEXEC', executionAuthorized: false, revision: 4 } });

  render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  expect(screen.getByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'active');
  expect(screen.getByTestId('emergency-revoke-panel')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Create annotation proposal' })).toBeDisabled();

  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm immediate revocation/i }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Revoke sandbox execution lease' })); });
  expect(revokeSandbox).toHaveBeenCalledTimes(1);
  expect(await screen.findByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'revoked');
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();
});

it('P11 regression: marks lease revoked in-session after successful revoke and clears revoked state if server still reports an active lease', async () => {
  const active = { ok: true, data: { ...result(true).data, serverNow: '2026-12-14T00:00:00.000Z', authorizationExpiresAt: '2026-12-14T00:05:00.000Z' } };
  capabilities.mockResolvedValueOnce(active).mockResolvedValueOnce({
    ok: true,
    data: { ...result(false).data, serverNow: '2026-12-14T00:00:01.000Z', authorizationExpiresAt: null },
  });
  revokeSandbox.mockResolvedValueOnce({ ok: true, data: { projectKey: 'TGEXEC', executionAuthorized: false, revision: 5 } });

  render(<GovernanceWorkspace />);
  expect(await screen.findByTestId('emergency-revoke-panel')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm immediate revocation/i }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Revoke sandbox execution lease' })); });
  expect(await screen.findByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'revoked');
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();

  // If the server still reports an unexpired lease on refresh, UI must NOT stay in 'revoked'.
  capabilities.mockResolvedValueOnce({
    ok: true,
    data: { ...result(false).data, serverNow: '2026-12-14T00:00:02.000Z', authorizationExpiresAt: '2026-12-14T00:05:00.000Z' },
  });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'active');
  expect(screen.getByTestId('emergency-revoke-panel')).toBeVisible();
});

it('P11 regression: treats missing expiry as disabled without revoke panel and malformed expiry as unknown fail-closed', async () => {
  // Missing expiry (undefined)
  capabilities.mockResolvedValueOnce({
    ok: true,
    data: { ...result(false).data, authorizationExpiresAt: undefined },
  });
  const first = render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  expect(screen.queryByTestId('lease-state-notice')).not.toBeInTheDocument();
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();
  first.unmount();

  // Malformed expiry string
  capabilities.mockResolvedValueOnce({
    ok: true,
    data: { ...result(false).data, serverNow: '2026-12-22T07:00:00.000Z', authorizationExpiresAt: 'not-a-date' },
  });
  const second = render(<GovernanceWorkspace />);
  expect(await screen.findByTestId('lease-state-notice')).toHaveAttribute('data-lease-state', 'unknown');
  expect(screen.getByTestId('lease-state-notice')).toHaveTextContent(/malformed/i);
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();
  second.unmount();

  // liveExecutionEnabled true with malformed expiry must fail closed as unknown
  capabilities.mockResolvedValueOnce({
    ok: true,
    data: { ...result(true).data, serverNow: '2026-12-22T07:00:00.000Z', authorizationExpiresAt: '2026-02-30T00:00:00.000Z' },
  });
  render(<GovernanceWorkspace />);
  expect(await screen.findByText(/Sandbox authorization status is unknown/i)).toBeVisible();
  expect(screen.queryByTestId('emergency-revoke-panel')).not.toBeInTheDocument();
});

it('P11 regression: assessLease and describeExecution cover expired, valid, revoked, missing, and malformed values', () => {
  const base = { liveExecutionEnabled: false, writeScopeActive: false, durableStorageEnabled: false, rollbackEnabled: false, blockers: [], serverNow: '2026-12-22T07:00:00.000Z' };

  expect(assessLease(null, false, false).state).toBe('unknown');
  expect(assessLease(null, true, false).state).toBe('expired');

  // Expired (past and exact boundary)
  expect(assessLease({ ...base, authorizationExpiresAt: '2026-12-21T18:37:51.231Z' })).toMatchObject({ state: 'expired', hasActiveLease: false });
  expect(assessLease({ ...base, authorizationExpiresAt: '2026-12-22T07:00:00.000Z' })).toMatchObject({ state: 'expired', hasActiveLease: false });

  // Valid (live and gated)
  expect(assessLease({ ...base, liveExecutionEnabled: true, authorizationExpiresAt: '2026-12-22T07:15:00.000Z' })).toMatchObject({ state: 'active', hasActiveLease: true });
  expect(assessLease({ ...base, liveExecutionEnabled: false, authorizationExpiresAt: '2026-12-22T07:15:00.000Z' })).toMatchObject({ state: 'active', hasActiveLease: true });

  // Revoked (in-session)
  expect(assessLease({ ...base, authorizationExpiresAt: null }, false, true)).toMatchObject({ state: 'revoked', hasActiveLease: false });

  // Missing (null / undefined)
  expect(assessLease({ ...base, authorizationExpiresAt: null })).toMatchObject({ state: 'disabled', hasActiveLease: false });
  expect(assessLease({ ...base, authorizationExpiresAt: undefined })).toMatchObject({ state: 'disabled', hasActiveLease: false });

  // Malformed expiry or serverNow
  for (const bad of ['', '   ', 'not-a-date', '2026-02-30T00:00:00.000Z', '1234', 12345 as unknown as string]) {
    expect(assessLease({ ...base, authorizationExpiresAt: bad })).toMatchObject({ state: 'unknown', hasActiveLease: false });
  }
  expect(assessLease({ ...base, serverNow: 'bad-now', authorizationExpiresAt: '2026-12-22T07:15:00.000Z' })).toMatchObject({ state: 'unknown', hasActiveLease: false });
  expect(assessLease({ ...base, serverNow: undefined, authorizationExpiresAt: '2026-12-22T07:15:00.000Z' })).toMatchObject({ state: 'unknown', hasActiveLease: false });

  // ISO offset without colon (Jira-style) is accepted
  expect(assessLease({ ...base, serverNow: '2026-12-22T02:00:00.000-0500', authorizationExpiresAt: '2026-12-22T02:15:00.000-0500' })).toMatchObject({ state: 'active', hasActiveLease: true });

  // ExecutionStatus pill labels distinguish all states
  expect(describeExecution({ capabilities: { ...base, authorizationExpiresAt: '2026-12-21T18:37:51.231Z' }, loading: false, authorizationExpired: false }).label).toBe('Lease expired');
  expect(describeExecution({ capabilities: { ...base, authorizationExpiresAt: '2026-12-22T07:15:00.000Z' }, loading: false, authorizationExpired: false }).label).toMatch(/^Lease active \(execution gated\)/);
  expect(describeExecution({ capabilities: { ...base, authorizationExpiresAt: null }, loading: false, authorizationExpired: false, leaseRevoked: true }).label).toBe('Lease revoked');
  expect(describeExecution({ capabilities: { ...base, authorizationExpiresAt: null }, loading: false, authorizationExpired: false }).label).toBe('Execution disabled');
  expect(describeExecution({ capabilities: { ...base, authorizationExpiresAt: 'invalid' }, loading: false, authorizationExpired: false }).label).toBe('Execution status unknown');
});

it('P15: validates numeric issueId, displays owned/unowned only, and shows sanitized server refusals', async () => {
  capabilities.mockResolvedValueOnce(result(false));
  getDispatchOwnership
    .mockResolvedValueOnce({ ok: true, data: { state: 'unowned' } })
    .mockResolvedValueOnce({ ok: true, data: { state: 'owned' } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'PROJECT_NOT_ALLOWLISTED', message: 'The issue is outside the configured sandbox.', retryable: false } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED', message: 'Global Jira administration is required.', retryable: false } });

  render(<GovernanceWorkspace />);
  expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
  expect(getDispatchOwnership).not.toHaveBeenCalled();

  const panel = screen.getByTestId('dispatch-ownership-panel');
  fireEvent.click(panel.querySelector('summary')!);
  const input = screen.getByLabelText('Jira issue ID');
  const btn = screen.getByRole('button', { name: 'Check dispatch ownership' });

  // Malformed input rejected client-side without calling the resolver
  fireEvent.change(input, { target: { value: '066409' } });
  fireEvent.click(btn);
  expect(screen.getByTestId('dispatch-ownership-validation')).toBeVisible();
  expect(getDispatchOwnership).not.toHaveBeenCalled();

  // Unowned
  fireEvent.change(input, { target: { value: '66409' } });
  await act(async () => { fireEvent.click(btn); });
  expect(getDispatchOwnership).toHaveBeenCalledWith('66409');
  expect(screen.getByTestId('dispatch-ownership-result')).toHaveAttribute('data-ownership-state', 'unowned');

  // Owned
  await act(async () => { fireEvent.click(btn); });
  expect(screen.getByTestId('dispatch-ownership-result')).toHaveAttribute('data-ownership-state', 'owned');

  // Outside sandbox / tenant isolation error
  fireEvent.change(input, { target: { value: '66400' } });
  await act(async () => { fireEvent.click(btn); });
  expect(screen.getByTestId('dispatch-ownership-error')).toHaveTextContent('PROJECT_NOT_ALLOWLISTED');
  expect(screen.queryByTestId('dispatch-ownership-result')).not.toBeInTheDocument();

  // Non-admin refusal
  fireEvent.change(input, { target: { value: '66409' } });
  await act(async () => { fireEvent.click(btn); });
  expect(screen.getByTestId('dispatch-ownership-error')).toHaveTextContent('TENANT_ADMIN_REQUIRED');
  expect(getDispatchOwnership).toHaveBeenCalledTimes(4);
});

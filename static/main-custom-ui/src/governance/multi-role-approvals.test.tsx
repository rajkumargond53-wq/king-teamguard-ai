import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
vi.mock('@forge/bridge', () => ({ invoke: vi.fn(), view: {}, router: {}, requestJira: vi.fn() }));
import { MultiRoleApprovals, MultiRoleAuditLedger } from './MultiRoleApprovals';

afterEach(cleanup);
const policy = { requiredRoles: ['engineering_reviewer', 'release_manager'], minDistinctApprovers: 2, revision: 3 };
const verdict = (over: Record<string, unknown> = {}) => ({ ok: true as const, data: { serverAuthorizationVerified: false, status: 'PENDING_APPROVAL', satisfiedRoles: [], missingRoles: ['engineering_reviewer', 'release_manager'], distinctApprovers: [], violations: [{ code: 'MISSING_REQUIRED_ROLE', message: 'Missing valid approval for role "engineering_reviewer".' }], recorded: [], ...over } });
const open = async () => {
  const details = screen.getByTestId(/^multirole-/) as HTMLDetailsElement;
  await act(async () => { details.open = true; fireEvent(details, new Event('toggle')); });
};

describe('Multi-role sign-off panel', () => {
  it('loads nothing until opened, then says plainly when no policy exists', async () => {
    const api = { getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: null })), verifyMultiRoleApprovalsServer: vi.fn(), recordMultiRoleApproval: vi.fn() };
    render(<MultiRoleApprovals subjectType="plan" subjectId="p-1" api={api as any} />);
    expect(api.getMultiRolePolicy).not.toHaveBeenCalled();
    await open();
    expect(await screen.findByText(/No multi-role policy is configured/)).toBeInTheDocument();
    expect(api.verifyMultiRoleApprovalsServer).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Approve as this role' })).toBeNull();
  });

  it('shows the server verdict and records an approval without sending any identity of its own', async () => {
    let current = verdict();
    const api = {
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: policy })),
      verifyMultiRoleApprovalsServer: vi.fn(async () => current),
      recordMultiRoleApproval: vi.fn(async (input: Record<string, unknown>) => {
        current = verdict({ satisfiedRoles: ['release_manager'], missingRoles: ['engineering_reviewer'], recorded: [{ accountId: 'acct-server', role: 'release_manager', decision: 'approved', at: '2026-12-20T11:00:00.000Z', expiresAt: '2026-12-21T11:00:00.000Z', current: true }] });
        return { ok: true as const, data: { ...input, recordedBy: 'acct-server' } };
      }),
    };
    render(<MultiRoleApprovals subjectType="governance" subjectId="decision-1" api={api as any} />);
    await open();
    expect(await screen.findByText('Waiting for role approvals')).toBeInTheDocument();
    expect(screen.getByText(/Policy revision 3/)).toHaveTextContent('refuses execution until it is satisfied');
    fireEvent.change(screen.getByLabelText('Your role'), { target: { value: 'release_manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve as this role' }));
    await waitFor(() => expect(api.recordMultiRoleApproval).toHaveBeenCalledTimes(1));
    const sent = api.recordMultiRoleApproval.mock.calls[0][0];
    expect(Object.keys(sent).sort()).toEqual(['decision', 'idempotencyKey', 'role', 'subjectId', 'subjectType']);
    expect(sent).toMatchObject({ subjectType: 'governance', subjectId: 'decision-1', role: 'release_manager', decision: 'approved' });
    expect(await screen.findByText(/for account acct-server, as identified by the server/)).toBeInTheDocument();
    expect(screen.getByText(/Met: Release manager/)).toBeInTheDocument();
    expect(screen.getByText(/Account acct-server/)).toBeInTheDocument();
  });

  it('displays server-returned decision digest and policy revision binding', async () => {
    const api = {
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: policy })),
      verifyMultiRoleApprovalsServer: vi.fn(async () => verdict({
        bindingDigest: 'a'.repeat(64),
        policyRevision: 3,
        policyDigest: 'b'.repeat(64),
        recorded: [{ accountId: 'acct-server', role: 'release_manager', decision: 'approved', at: '2026-12-20T11:00:00.000Z', expiresAt: '2026-12-21T11:00:00.000Z', policyRevision: 3, current: true }],
      })),
      recordMultiRoleApproval: vi.fn(),
    };
    render(<MultiRoleApprovals subjectType="governance" subjectId="decision-1" api={api as any} />);
    await open();
    expect(await screen.findByText(/aaaaaaaaaaaa…/)).toBeInTheDocument();
    expect(screen.getByText(/bbbbbbbbbbbb…/)).toBeInTheDocument();
    expect(screen.getByText(/Account acct-server · expires .* · policy rev 3/)).toBeInTheDocument();
  });

  it('shows a server refusal as is, and withdrawal uses the same identity-free request', async () => {
    const api = {
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: policy })),
      verifyMultiRoleApprovalsServer: vi.fn(async () => verdict()),
      recordMultiRoleApproval: vi.fn(async (_input: Record<string, unknown>) => ({ ok: false as const, error: { code: 'ROLE_NOT_GRANTED', message: 'You do not hold an active server-assigned "engineering_reviewer" role.' } })),
    };
    render(<MultiRoleApprovals subjectType="plan" subjectId="p-1" api={api as any} />);
    await open();
    await screen.findByText('Waiting for role approvals');
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw my approval' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ROLE_NOT_GRANTED');
    expect(api.recordMultiRoleApproval.mock.calls[0][0]).toMatchObject({ decision: 'revoked', role: 'engineering_reviewer' });
  });

  it('reports the audit chain verdict, including a failed chain and a refusal', async () => {
    const results = [
      { ok: true, data: { chain: 'multi-role', valid: true, complete: true, sequence: 4, verifiedThrough: 4, issue: null } },
      { ok: true, data: { chain: 'multi-role', valid: false, complete: false, sequence: 4, verifiedThrough: 1, issue: 'Audit sequence, linkage, tenant or event digest is invalid.' } },
      { ok: false, error: { code: 'TENANT_ADMIN_REQUIRED', message: 'Global admin needed.' } },
    ];
    const api = { verifyMultiRoleAuditLedger: vi.fn(async () => results.shift() as any) };
    render(<MultiRoleAuditLedger api={api} />);
    const button = screen.getByRole('button', { name: 'Verify multi-role audit chain' });
    fireEvent.click(button); expect(await screen.findByText('Multi-role audit: verified')).toBeInTheDocument();
    fireEvent.click(button); expect(await screen.findByText('Multi-role audit: failed')).toBeInTheDocument();
    fireEvent.click(button); expect(await screen.findByText('Multi-role audit check: not run')).toBeInTheDocument();
  });

  it('prevents duplicate in-flight resolver calls and keeps keyboard focus on the button', async () => {
    let resolveCall!: (value: unknown) => void;
    const api = { verifyMultiRoleAuditLedger: vi.fn(() => new Promise((resolve) => { resolveCall = resolve; }) as any) };
    render(<MultiRoleAuditLedger api={api} />);
    const button = screen.getByRole('button', { name: 'Verify multi-role audit chain' });
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(api.verifyMultiRoleAuditLedger).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    expect(button).toHaveFocus();
    await act(async () => {
      resolveCall({ ok: true, data: { chain: 'multi-role', valid: true, complete: true, sequence: 0, verifiedThrough: 0, issue: null } });
    });
    expect(await screen.findByText('Multi-role audit: verified')).toBeInTheDocument();
    expect(screen.getByText('The ledger holds no events yet.')).toBeInTheDocument();
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveFocus();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createHash } from 'node:crypto';

// UI-to-resolver wiring. The panels render with their default jiraApi; @forge/bridge invoke is routed to
// the real resolver handler, which runs the real services against an in-memory stand-in for Forge KVS.
// The signed-in account lives only in the Forge context below, never in what the page sends.
const { requestJira, requestConfluence, store, admins, session, sent } = vi.hoisted(() => ({
  requestJira: vi.fn(),
  requestConfluence: vi.fn(),
  store: new Map<string, any>(),
  admins: new Set<string>(),
  session: { accountId: 'admin' },
  sent: [] as Array<{ key: string; payload: unknown }>,
}));
vi.mock('@forge/api', () => ({
  default: { asUser: () => ({ requestJira, requestConfluence }) },
  getAppContext: () => ({ environmentType: 'DEVELOPMENT' }),
  route: (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((result, part, index) => result + part + String(values[index] ?? ''), ''),
}));
vi.mock('@forge/kvs', () => {
  type Condition = { property: string; exists?: boolean; value?: unknown };
  class Filter {
    conditions: Condition[] = [];
    and(property: string, test: Omit<Condition, 'property'>) { this.conditions.push({ property, ...test }); return this; }
    filters() { return this.conditions; }
  }
  const query = () => {
    let partition: [string, string] = ['', '']; let after = -1; let max = 100;
    const q: any = {
      index: (_name: string, options: { partition: [string, string] }) => { partition = options.partition; return q; },
      where: (condition: { gt: number }) => { after = condition.gt; return q; },
      sort: () => q,
      limit: (value: number) => { max = value; return q; },
      getMany: async () => {
        const rows = [...store.entries()].filter(([, v]) => v.tenantId === partition[0] && v.recordType === partition[1] && (v.sequence ?? 0) > after)
          .sort((a, b) => (a[1].sequence ?? 0) - (b[1].sequence ?? 0)).map(([key, value]) => ({ key, value: structuredClone(value) }));
        return { results: rows.slice(0, max), nextCursor: rows.length > max ? 'more' : undefined };
      },
    };
    return q;
  };
  const transact = () => {
    const ops: Array<{ key: string; value?: any; conditions?: Filter; mode: 'set' | 'check' | 'delete' }> = [];
    const t = {
      set: (key: string, value: any, options: { conditions?: Filter }) => { ops.push({ key, value: structuredClone(value), conditions: options.conditions, mode: 'set' }); return t; },
      check: (key: string, options: { conditions: Filter }) => { ops.push({ key, conditions: options.conditions, mode: 'check' }); return t; },
      delete: (key: string, options: { conditions?: Filter } = {}) => { ops.push({ key, conditions: options.conditions, mode: 'delete' }); return t; },
      execute: async () => {
        for (const { key, conditions } of ops) {
          const row = store.get(key);
          if (conditions?.filters().some(condition => condition.exists === false
            ? row?.[condition.property] !== undefined : row?.[condition.property] !== condition.value)) throw new Error('conditional storage conflict');
        }
        for (const { key, value, mode } of ops) {
          if (mode === 'set') store.set(key, value);
          if (mode === 'delete') store.delete(key);
        }
      },
    };
    return t;
  };
  return {
    default: { entity: () => ({ get: async (key: string) => (store.has(key) ? structuredClone(store.get(key)) : undefined), query }), transact },
    Filter, FilterConditions: { notExists: () => ({ exists: false }), equalTo: (value: unknown) => ({ value }) }, Sort: { ASC: 'ASC', DESC: 'DESC' }, WhereConditions: { greaterThan: (value: number) => ({ gt: value }) },
  };
});
vi.mock('@forge/bridge', async () => {
  const { handler } = await import('../../../../src/jira-admin-page');
  return {
    view: {}, router: {}, requestJira: vi.fn(),
    invoke: async (key: string, payload: unknown) => {
      sent.push({ key, payload: structuredClone(payload ?? null) });
      return handler({ call: { functionKey: key, payload }, context: { cloudId: 'tenant-a', accountId: session.accountId } }, { principal: { accountId: session.accountId } });
    },
  };
});

import { handler } from '../../../../src/jira-admin-page';
import { MultiRoleAdmin } from '../governance/MultiRoleAdmin';
import { MultiRoleAuditLedger } from '../governance/MultiRoleApprovals';
import { ConfluenceEvidencePanel } from '../enterprise/ConfluenceEvidencePanel';

const TENANT = 'tenant-a';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const as = (accountId: string) => { session.accountId = accountId; };
const call = (functionKey: string, payload: unknown, accountId: string) => handler({ call: { functionKey, payload }, context: { cloudId: TENANT, accountId } }, { principal: { accountId } }) as Promise<any>;
const roleRecords = () => [...store.values()].filter((value) => typeof value.recordType === 'string' && value.recordType.startsWith('role-'));

async function openAdmin() {
  render(<MultiRoleAdmin />);
  const details = screen.getByTestId('multirole-admin') as HTMLDetailsElement;
  await act(async () => { details.open = true; fireEvent(details, new Event('toggle')); });
  await screen.findByTestId('multirole-policy-current');
}
const check = (name: string | RegExp, scope: HTMLElement = document.body) => fireEvent.click(within(scope).getByRole('checkbox', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

async function createPolicy() {
  const required = screen.getByRole('group', { name: 'Required roles' });
  check('Engineering reviewer', required); check('Release manager', required);
  type('Different people required', '2');
  check(/I understand that while a policy exists/);
  await click('Create policy');
}

beforeEach(() => {
  store.clear(); admins.clear(); sent.length = 0; as('admin');
  requestJira.mockReset().mockImplementation(async (path: string, options?: { body?: string }) => {
    if (path.startsWith('/rest/api/3/mypermissions')) {
      const asked = new URLSearchParams(path.split('?')[1]).get('permissions') ?? '';
      const granted = asked === 'ADMINISTER' ? admins.has(session.accountId) : true;
      return { status: 200, ok: true, json: async () => ({ permissions: { [asked]: { havePermission: granted } } }) };
    }
    if (path === '/rest/api/3/permissions/check' && admins.has(session.accountId)) {
      const proposer = JSON.parse(options?.body ?? '{}').accountId;
      return { status: 200, ok: true, json: async () => ({ globalPermissions: admins.has(proposer) ? ['ADMINISTER'] : [] }) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
  });
  requestConfluence.mockReset();
});
afterEach(cleanup);

describe('Multi-role administration panel → real resolvers', () => {
  it('requires a second administrator to review and explicitly confirm the disabled policy', async () => {
    admins.add('admin'); admins.add('second-admin');
    await openAdmin();
    await createPolicy();
    await click('Request policy disable');
    expect(await screen.findByText(/A different global Jira administrator must review/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm policy transition' })).not.toBeInTheDocument();
    cleanup();
    as('second-admin');
    await openAdmin();
    await click('Review policy transition');
    expect(await screen.findByText(/Disable policy and withhold new approvals and execution/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm policy transition' })).toBeDisabled();
    check('I confirm this exact policy change.');
    await click('Confirm policy transition');
    expect(screen.getByTestId('multirole-policy-current')).toHaveTextContent('Revision 2 · Disabled');
    expect(screen.getByRole('button', { name: 'Propose role grant' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Request reactivation' })).toBeEnabled();
    const request = sent.find(item => item.key === 'confirmMultiRolePolicyTransition')!;
    expect(Object.keys(request.payload as object).sort()).toEqual(['confirm', 'confirmationDigest', 'expectedTransitionRevision', 'idempotencyKey']);
  });
  it('a non-administrator sees the server refusal and nothing is stored', async () => {
    as('mallory');
    await openAdmin();
    expect(screen.getByTestId('multirole-policy-current')).toHaveTextContent('No multi-role policy is configured');
    await createPolicy();
    expect(await screen.findByRole('alert')).toHaveTextContent('Refused by the server: TENANT_ADMIN_REQUIRED');
    expect(roleRecords()).toHaveLength(0);
    // The page sent no identity and no administrator claim of its own.
    const policyCall = sent.find((item) => item.key === 'setMultiRolePolicy')!.payload as Record<string, unknown>;
    expect(Object.keys(policyCall).sort()).toEqual(['expectedRevision', 'idempotencyKey', 'maxApprovalTtlMs', 'minDistinctApprovers', 'requiredRoles']);
  });

  it('an administrator saves a policy only after confirming; the server names who saved it', async () => {
    admins.add('admin');
    await openAdmin();
    expect(screen.getByRole('button', { name: 'Create policy' })).toBeDisabled();
    await createPolicy();
    expect(await screen.findByText(/Policy revision 1 saved by account admin, as identified by the server/)).toBeInTheDocument();
    expect(screen.getByTestId('multirole-policy-current')).toHaveTextContent('Revision 1: Engineering reviewer, Release manager, from at least 2 different people');
    expect((await call('getMultiRolePolicy', {}, 'anyone')).data).toMatchObject({ revision: 1, requiredRoles: ['engineering_reviewer', 'release_manager'], minDistinctApprovers: 2, updatedBy: 'admin' });
  });

  it('assigns (via two-admin confirmation) and revokes roles immediately; bad input is never sent; self-grants and stale revisions are refused', async () => {
    admins.add('admin'); admins.add('second-admin');
    await openAdmin();
    await createPolicy();
    await screen.findByText(/Policy revision 1 saved/);
    const assign = screen.getByRole('group', { name: 'Roles to assign' });

    const before = sent.length;
    type('Atlassian account ID', 'not an id!');
    check('Engineering reviewer', assign);
    await click('Propose role grant');
    expect(await screen.findByText(/Enter the person’s Atlassian account ID.*Nothing was sent/)).toBeInTheDocument();
    expect(sent.length).toBe(before);

    type('Atlassian account ID', 'admin');
    await click('Propose role grant');
    expect(await screen.findByText(/Refused by the server: SELF_ROLE_GRANT_CONFLICT/)).toBeInTheDocument();

    type('Atlassian account ID', 'bob');
    await click('Propose role grant');
    expect(await screen.findByText(/Role grant request revision 1 saved for bob\. A different global Jira administrator must confirm it\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm role grant' })).not.toBeInTheDocument();
    cleanup();

    as('second-admin');
    await openAdmin();
    type('Atlassian account ID', 'bob');
    await click('Review role grant');
    expect(await screen.findByText(/Engineering reviewer for account bob\. Requested by admin\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm role grant' })).toBeDisabled();
    check('I confirm this exact role grant.');
    await click('Confirm role grant');
    expect(await screen.findByText(/Assigned Engineering reviewer to account bob \(revision 1\), confirmed by account second-admin as identified by the server/)).toBeInTheDocument();
    expect(screen.getByLabelText('Current revision')).toHaveValue('1');

    type('Current revision', '7');
    await click('Revoke this account’s roles');
    expect(await screen.findByText(/Refused by the server: CONCURRENT_MODIFICATION/)).toBeInTheDocument();

    type('Current revision', '1');
    type('Reason for revoking', 'Left the release team');
    await click('Revoke this account’s roles');
    expect(await screen.findByText(/Roles revoked for account bob \(revision 2\) by account second-admin, as identified by the server/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Assignments changed in this session' })).getByText('Revoked')).toBeInTheDocument();

    // Losing administration between actions: the next change is refused by the server.
    admins.delete('second-admin');
    type('Atlassian account ID', 'carol');
    type('Current revision', '');
    check('Engineering reviewer', screen.getByRole('group', { name: 'Roles to assign' }));
    await click('Propose role grant');
    expect(await screen.findByText(/Refused by the server: TENANT_ADMIN_REQUIRED/)).toBeInTheDocument();
  });

  it('the audit-chain check verifies the events the panel produced', async () => {
    admins.add('admin'); admins.add('second-admin');
    await openAdmin();
    await createPolicy();
    await screen.findByText(/Policy revision 1 saved/);
    type('Atlassian account ID', 'bob');
    check('QA reviewer', screen.getByRole('group', { name: 'Roles to assign' }));
    await click('Propose role grant');
    await screen.findByText(/Role grant request revision 1 saved for bob/);
    cleanup();
    as('second-admin');
    await openAdmin();
    type('Atlassian account ID', 'bob');
    await click('Review role grant');
    check('I confirm this exact role grant.');
    await click('Confirm role grant');
    await screen.findByText(/Assigned QA reviewer to account bob/);
    cleanup();
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      render(<MultiRoleAuditLedger />);
      await click('Verify multi-role audit chain');
      expect(await screen.findByText('Multi-role audit: verified')).toBeInTheDocument();
      expect(screen.getByText('All 3 recorded events are present and linked in order.')).toBeInTheDocument();
      const verifiedLogs = infoSpy.mock.calls
        .map((args) => { try { return JSON.parse(String(args[0])); } catch { return null; } })
        .filter((entry) => entry?.event === 'multirole_audit_verified');
      expect(verifiedLogs).toHaveLength(1);
      expect(verifiedLogs[0]).toMatchObject({ event: 'multirole_audit_verified', valid: true, complete: true, sequence: 3 });
      expect(verifiedLogs[0]).not.toHaveProperty('accountId');
      expect(verifiedLogs[0]).not.toHaveProperty('tenantId');
      expect(verifiedLogs[0]).not.toHaveProperty('headHash');
    } finally {
      infoSpy.mockRestore();
    }
    // Not an administrator: the same check is refused, not shown as verified.
    admins.delete('second-admin');
    cleanup();
    render(<MultiRoleAuditLedger />);
    await click('Verify multi-role audit chain');
    expect(await screen.findByText('Multi-role audit check: not run')).toBeInTheDocument();
  });
});

describe('Confluence evidence panel → real readConfluenceReleaseEvidence resolver', () => {
  const BODY = '<p>Release 5.0.0 sign-off — SECRET-BODY-TEXT</p>';
  const page = (over: Record<string, unknown> = {}) => ({ id: '123456', spaceId: '98765', title: 'Release 5.0.0 checklist', version: { number: 7, createdAt: new Date(Date.now() - 3_600_000).toISOString() }, body: { storage: { value: BODY } }, ...over });
  const reply = (status: number, json: unknown) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(json) });
  const fill = (pageId: string, spaces: string) => { type('Page ID', pageId); type('Allowed space IDs', spaces); };

  it('reads one page as the user and shows metadata and the body digest, never the body', async () => {
    requestConfluence.mockResolvedValue(reply(200, page()));
    render(<ConfluenceEvidencePanel />);
    fill('123456', '98765, 11111');
    await click('Read page evidence');
    const result = await screen.findByTestId('confluence-evidence-result');
    expect(result).toHaveTextContent('Live Confluence read · read-only');
    expect(result).toHaveTextContent('Release 5.0.0 checklist · ID 123456 · version 7');
    expect(result).toHaveTextContent('98765 (in your allowlist)');
    expect(result).toHaveTextContent(sha(BODY));
    expect(document.body.textContent).not.toContain('SECRET-BODY-TEXT');
    expect(requestConfluence).toHaveBeenCalledTimes(1);
    expect(String(requestConfluence.mock.calls[0][0])).toBe('/wiki/api/v2/pages/123456?body-format=storage');
    expect(sent.at(-1)).toEqual({ key: 'readConfluenceReleaseEvidence', payload: { pageId: '123456', allowedSpaceIds: ['98765', '11111'], maxAgeHours: 168 } });
  });

  it('refuses space keys, bad page IDs and oversized lists before anything is sent', async () => {
    render(<ConfluenceEvidencePanel />);
    for (const [pageId, spaces, text] of [
      ['123456', 'ENG', /"ENG" is not a space ID/], ['12a', '98765', /The page ID is a number/], ['123456', '', /at least one Confluence space ID/],
      ['123456', Array.from({ length: 26 }, (_, i) => String(i + 1)).join(' '), /at most 25 space IDs/],
    ] as const) {
      fill(pageId, spaces);
      await click('Read page evidence');
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
    expect(sent).toHaveLength(0);
    expect(requestConfluence).not.toHaveBeenCalled();
  });

  it.each([
    ['a page outside the allowlist', reply(200, page({ spaceId: '55555' })), 'CONFLUENCE_SPACE_NOT_ALLOWED'],
    ['Confluence denying the user', reply(403, {}), 'CONFLUENCE_ACCESS_DENIED'],
    ['a page too old for the limit', reply(200, page({ version: { number: 2, createdAt: '2020-01-01T00:00:00.000Z' } })), 'CONFLUENCE_PAGE_STALE'],
  ])('fails closed on %s and records no evidence', async (_name, response, code) => {
    requestConfluence.mockResolvedValue(response);
    render(<ConfluenceEvidencePanel />);
    fill('123456', '98765');
    await click('Read page evidence');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not verified · no evidence recorded');
    expect(alert).toHaveTextContent(code);
    expect(screen.queryByTestId('confluence-evidence-result')).toBeNull();
    expect(document.body.textContent).not.toContain('SECRET-BODY-TEXT');
  });
});

describe('client roles and capability declarations grant nothing', () => {
  it('a forged administrator flag or account in the payload is ignored by the role resolvers', async () => {
    const forged = { accountId: 'admin', isAdmin: true, actor: { accountId: 'admin' }, capabilities: { tenantAdmin: true } };
    admins.add('admin');
    as('mallory'); // asUser() permission checks follow the calling account, as in Forge.
    for (const [key, payload] of [
      ['setMultiRolePolicy', { requiredRoles: ['qa_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'a'.repeat(32), ...forged }],
      ['setMultiRoleAssignment', { targetAccountId: 'bob', roles: ['qa_reviewer'], expectedRevision: null, idempotencyKey: 'b'.repeat(32), ...forged }],
      ['revokeMultiRoleAssignment', { targetAccountId: 'bob', expectedRevision: 1, idempotencyKey: 'c'.repeat(32), ...forged }],
      ['verifyMultiRoleAuditLedger', forged],
    ] as const) expect(await call(key, payload, 'mallory')).toMatchObject({ ok: false, error: { code: 'TENANT_ADMIN_REQUIRED' } });
    expect(store.size).toBe(0);
  });

  it('P19-2: disables prohibited role-grant and policy lifecycle controls outside Development while keeping immediate revoke enabled', async () => {
    render(<MultiRoleAdmin lifecycleAllowed={false} />);
    const details = screen.getByTestId('multirole-admin') as HTMLDetailsElement;
    await act(async () => { details.open = true; fireEvent(details, new Event('toggle')); });
    await screen.findByTestId('multirole-policy-current');
    expect(screen.getByTestId('multirole-env-disabled')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create policy' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Propose role grant' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Review role grant' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Revoke this account’s roles' })).toBeEnabled();
  });
});

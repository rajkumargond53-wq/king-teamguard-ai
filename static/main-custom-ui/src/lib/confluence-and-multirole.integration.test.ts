import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CONFLUENCE_LIMITS, readConfluenceReleaseEvidence } from '../../../../src/confluence-evidence.js';
import {
  ForgeMultiRoleRepository,
  ServerMultiRoleGovernanceService,
  type ServerApprovalSet,
  type ServerSubjectFacts,
  type MultiRoleRepository,
  type MultiRoleTransaction,
  type ServerRoleAssignment,
  type ServerRolePolicy,
} from '../../../../src/governance/multi-role-server';
import type { AuditEvent, AuditLedger, GovernanceActor } from '../../../../src/governance/contracts';

const NOW_ISO = '2026-12-20T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const BINDING_A = 'a'.repeat(64);
const BINDING_B = 'b'.repeat(64);

function seedSubject(rows: Map<string, any>, facts: ServerSubjectFacts) {
  const [kind, id] = facts.subject.split(':');
  const recordType = kind === 'plan' ? 'plan' : 'decision';
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  rows.set(`${recordType}:${hash(facts.tenantId)}:${hash(id)}`, {
    tenantId: facts.tenantId, recordType, revision: facts.revision,
    payload: { [kind === 'plan' ? 'digest' : 'decisionDigest']: facts.bindingDigest },
  });
}

function makeMemoryRepo(): { repo: MultiRoleRepository; auditEvents: AuditEvent[] } {
  const policies = new Map<string, ServerRolePolicy>();
  const assignments = new Map<string, ServerRoleAssignment>();
  const approvalSets = new Map<string, ServerApprovalSet>();
  const claims = new Set<string>();
  const ledgers = new Map<string, AuditLedger>();
  const auditEvents: AuditEvent[] = [];

  const repo: MultiRoleRepository = {
    async transact(tenantId, work) {
      let pendingPolicy: { record: ServerRolePolicy; expected: number | null } | null = null;
      const pendingAssignments = new Map<string, { record: ServerRoleAssignment; expected: number | null }>();
      const pendingClaims: string[] = [];
      let pendingApprovals: { record: ServerApprovalSet; expected: number | null } | null = null;
      let pendingLedger: { head: AuditLedger; event: AuditEvent; expected: number } | null = null;

      const tx: MultiRoleTransaction = {
        getRolePolicy: async () => policies.get(tenantId) ?? null,
        putRolePolicy: async (record, expected) => { pendingPolicy = { record, expected }; },
        getRoleAssignment: async (accountId) => assignments.get(`${tenantId}::${accountId}`) ?? null,
        putRoleAssignment: async (record, expected) => { pendingAssignments.set(`${tenantId}::${record.accountId}`, { record, expected }); },
        getApprovalSet: async (subject) => approvalSets.get(`${tenantId}::${subject}`) ?? null,
        putApprovalSet: async (record, expected) => { pendingApprovals = { record, expected }; },
        getDecision: async () => null,
        putDecision: async () => { throw new Error('unused'); },
        claimReplayKey: async (key) => {
          const full = `${tenantId}:replay:${key}`;
          if (claims.has(full) || pendingClaims.includes(full)) return false;
          pendingClaims.push(full);
          return true;
        },
        claimIdempotencyKey: async (key) => {
          const full = `${tenantId}:idemp:${key}`;
          if (claims.has(full) || pendingClaims.includes(full)) return false;
          pendingClaims.push(full);
          return true;
        },
        getLedger: async () => ledgers.get(tenantId) ?? { tenantId, sequence: 0, headHash: '0'.repeat(64) },
        putLedger: async (head, event, expected) => { pendingLedger = { head, event, expected }; },
      };

      const result = await work(tx);

      if (pendingPolicy) {
        const pp = pendingPolicy as { record: ServerRolePolicy; expected: number | null };
        const cur = policies.get(tenantId)?.revision ?? null;
        if (cur !== pp.expected) throw new Error('CAS policy conflict');
        policies.set(tenantId, pp.record);
      }
      for (const [k, v] of pendingAssignments) {
        const cur = assignments.get(k)?.revision ?? null;
        if (cur !== v.expected) throw new Error('CAS assignment conflict');
        assignments.set(k, v.record);
      }
      if (pendingApprovals) {
        const pa = pendingApprovals as { record: ServerApprovalSet; expected: number | null };
        const k = `${tenantId}::${pa.record.subject}`;
        if ((approvalSets.get(k)?.revision ?? null) !== pa.expected) throw new Error('CAS approvals conflict');
        approvalSets.set(k, pa.record);
      }
      for (const c of pendingClaims) claims.add(c);
      if (pendingLedger) {
        const pl = pendingLedger as { head: AuditLedger; event: AuditEvent; expected: number };
        ledgers.set(tenantId, pl.head);
        auditEvents.push(pl.event);
      }
      return result;
    },
    // Audit-chain reads are covered with the Forge adapter below; this in-memory repo keeps only the event list.
    async listAuditEvents(tenantId, afterSequence, limit) {
      const events = auditEvents.filter((event) => event.tenantId === tenantId && event.sequence > afterSequence).slice(0, limit);
      return { events, nextSequence: null };
    },
  };
  return { repo, auditEvents };
}

function makeConfluenceResponse(status: number, body: unknown) {
  return { status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}

describe('Confluence read-only evidence (asUser, zero-copy SHA-256)', () => {
  const actor = { tenantId: 'cloud-tenant-1', accountId: 'acct-user-1' };
  const html = '<p>Release sign-off notes for v4.29.0</p>';
  const expectedHash = createHash('sha256').update(html, 'utf8').digest('hex');

  it('returns hashed metadata only (zero raw HTML) for an allowlisted fresh page', async () => {
    const res = (await readConfluenceReleaseEvidence({
      actor,
      payload: { pageId: '123456', allowedSpaceIds: ['999'] },
      now: () => NOW_MS,
      requestConfluence: (async () =>
        makeConfluenceResponse(200, {
          id: '123456',
          spaceId: '999',
          title: 'Release Checklist',
          version: { number: 4, createdAt: '2026-12-20T10:00:00.000Z' },
          body: { storage: { value: html } },
        })) as any,
    })) as any;
    expect(res.ok).toBe(true);
    expect(res.source).toBe('ATLASSIAN_CONFLUENCE_NATIVE_READ_ONLY');
    expect(res.isLiveAtlassian).toBe(true);
    expect(res.contentSha256).toBe(expectedHash);
    expect(JSON.stringify(res)).not.toContain(html);
  });

  it('fails closed on cross-tenant cloudId override, missing allowlist, wrong space, bad pageId, HTTP errors, oversize, and stale/future pages', async () => {
    const run = async (payload: Record<string, unknown>, response: unknown, act: unknown = actor): Promise<any> =>
      readConfluenceReleaseEvidence({
        actor: act as any,
        payload,
        now: () => NOW_MS,
        requestConfluence: (async () => response) as any,
      });

    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(200, {}), { tenantId: '', accountId: 'a' })).error.code).toBe('IDENTITY_REQUIRED');
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'], cloudId: 'cloud-tenant-other' }, makeConfluenceResponse(200, {}))).error.code).toBe('TENANT_MISMATCH');
    expect((await run({ pageId: '../evil', allowedSpaceIds: ['999'] }, makeConfluenceResponse(200, {}))).error.code).toBe('INVALID_PAGE_ID');
    expect((await run({ pageId: '123' }, makeConfluenceResponse(200, {}))).error.code).toBe('SPACE_ALLOWLIST_REQUIRED');
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(403, 'forbidden'))).error.code).toBe('CONFLUENCE_ACCESS_DENIED');
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(429, 'rate limited'))).error.code).toBe('CONFLUENCE_RATE_LIMITED');
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(200, 'x'.repeat(CONFLUENCE_LIMITS.maxBodyBytes + 1)))).error.code).toBe('CONFLUENCE_RESPONSE_TOO_LARGE');

    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(200, {
      id: '123', spaceId: '555', version: { number: 1, createdAt: NOW_ISO },
    }))).error.code).toBe('CONFLUENCE_SPACE_NOT_ALLOWED');

    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(200, {
      id: '123', spaceId: '999', version: { number: 1, createdAt: '2026-11-01T00:00:00.000Z' },
    }))).error.code).toBe('CONFLUENCE_PAGE_STALE');

    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, makeConfluenceResponse(200, {
      id: '123', spaceId: '999', version: { number: 1, createdAt: '2026-12-20T13:00:00.000Z' },
    }))).error.code).toBe('CONFLUENCE_IN_FUTURE');
  });

  it('accepts only numeric space IDs, refuses space keys, and checks the spaceId the page reports', async () => {
    const page = (spaceId: unknown) => makeConfluenceResponse(200, { id: '123', spaceId, version: { number: 1, createdAt: NOW_ISO }, body: { storage: { value: '<p>x</p>' } } });
    const run = async (payload: Record<string, unknown>, response: unknown): Promise<any> => readConfluenceReleaseEvidence({ actor, payload, now: () => NOW_MS, requestConfluence: (async () => response) as any });
    const request = vi.fn();
    expect((await readConfluenceReleaseEvidence({ actor, payload: { pageId: '123', allowedSpaceKeys: ['REL'] }, now: () => NOW_MS, requestConfluence: request as any }) as any).error.code).toBe('SPACE_KEYS_NOT_SUPPORTED');
    expect((await readConfluenceReleaseEvidence({ actor, payload: { pageId: '123', allowedSpaceIds: ['9'], allowedSpaceKeys: ['REL'] }, now: () => NOW_MS, requestConfluence: request as any }) as any).error.code).toBe('SPACE_KEYS_NOT_SUPPORTED');
    for (const bad of [['REL'], ['12a'], [''], [], ['1'.repeat(21)], Array.from({ length: 26 }, (_, i) => String(i + 1)), 'not-a-list', [9]]) {
      expect((await readConfluenceReleaseEvidence({ actor, payload: { pageId: '123', allowedSpaceIds: bad }, now: () => NOW_MS, requestConfluence: request as any }) as any).error.code, JSON.stringify(bad)).toBe('INVALID_SPACE_ALLOWLIST');
    }
    expect(request).not.toHaveBeenCalled(); // every refusal above happens before any Confluence read
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, page(undefined))).error.code).toBe('CONFLUENCE_SPACE_ID_INVALID');
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, page('99x'))).error.code).toBe('CONFLUENCE_SPACE_ID_INVALID');
    expect((await run({ pageId: '123', allowedSpaceIds: ['999'] }, page({ id: '999' }))).error.code).toBe('CONFLUENCE_SPACE_ID_INVALID');
    const ok = await run({ pageId: '123', allowedSpaceIds: ['999'] }, page(999));
    expect(ok).toMatchObject({ ok: true, spaceId: '999' });
    expect(ok).not.toHaveProperty('spaceKey');
  });
});

describe('Confluence bounded reads (RC audit regression)', () => {
  const actor = { tenantId: 'cloud-tenant-1', accountId: 'acct-user-1' };
  const payload = { pageId: '123', allowedSpaceIds: ['9'] };
  it('refuses a declared oversize body without reading it', async () => {
    const text = vi.fn(async () => 'x');
    const res: any = await readConfluenceReleaseEvidence({ actor, payload, now: () => NOW_MS, requestConfluence: (async () => ({ status: 200, headers: { get: (h: string) => (h === 'content-length' ? String(5_000_000) : null) }, text })) as any });
    expect(res.error.code).toBe('CONFLUENCE_RESPONSE_TOO_LARGE');
    expect(text).not.toHaveBeenCalled();
  });
  it('stops a streamed body as soon as it passes the cap', async () => {
    let pulled = 0;
    async function* body() { for (let i = 0; i < 100; i += 1) { pulled += 1; yield new Uint8Array(16 * 1024); } }
    const res: any = await readConfluenceReleaseEvidence({ actor, payload, now: () => NOW_MS, requestConfluence: (async () => ({ status: 200, headers: { get: () => null }, body: body() })) as any });
    expect(res.error.code).toBe('CONFLUENCE_RESPONSE_TOO_LARGE');
    expect(pulled).toBe(5); // 5 × 16 KiB = 80 KiB > 64 KiB
  });
  it('applies the 5 s deadline to the body read as well', async () => {
    vi.useFakeTimers();
    try {
      const pending = readConfluenceReleaseEvidence({ actor, payload, now: () => NOW_MS, requestConfluence: (async () => ({ status: 200, text: () => new Promise<string>(() => undefined) })) as any });
      await vi.advanceTimersByTimeAsync(CONFLUENCE_LIMITS.timeoutMs + 10);
      expect(((await pending) as any).error.code).toBe('CONFLUENCE_TIMEOUT');
    } finally { vi.useRealTimers(); }
  });
});

describe('Server-side multi-role governance (adversarial authorization & isolation)', () => {
  const adminA: GovernanceActor = { tenantId: 'tenant-A', accountId: 'admin-a' };
  const projectAdminA: GovernanceActor = { tenantId: 'tenant-A', accountId: 'proj-admin-a' };
  const adminB: GovernanceActor = { tenantId: 'tenant-B', accountId: 'admin-b' };

  function makeService(globalAdmins: Set<string>) {
    const { repo, auditEvents } = makeMemoryRepo();
    const service = new ServerMultiRoleGovernanceService(
      repo,
      { hasGlobalAdminPermission: async (actor) => globalAdmins.has(`${actor.tenantId}:${actor.accountId}`), canManagePolicyLifecycle: () => true },
      () => NOW_MS,
    );
    return { service, auditEvents };
  }

  it('rejects project-level admins, self-grants, replay keys, and concurrent revision races', async () => {
    const { service, auditEvents } = makeService(new Set(['tenant-A:admin-a', 'tenant-B:admin-b']));

    // Project-level admin (not global ADMINISTER) must be refused.
    await expect(service.setPolicy(projectAdminA, {
      requiredRoles: ['engineering_reviewer', 'release_manager'],
      minDistinctApprovers: 2,
      expectedRevision: null,
      idempotencyKey: 'idemp-policy-proj-1',
    })).rejects.toThrow(/global Jira ADMINISTER/i);

    // Global admin succeeds.
    const policy = await service.setPolicy(adminA, {
      requiredRoles: ['engineering_reviewer', 'release_manager'],
      minDistinctApprovers: 2,
      expectedRevision: null,
      idempotencyKey: 'idemp-policy-0001',
    });
    expect(policy.revision).toBe(1);

    // Replay of same idempotencyKey refused.
    await expect(service.setPolicy(adminA, {
      requiredRoles: ['engineering_reviewer'],
      minDistinctApprovers: 1,
      expectedRevision: 1,
      idempotencyKey: 'idemp-policy-0001',
    })).rejects.toThrow(/already been used/i);

    // Concurrent race (stale expectedRevision) refused.
    await expect(service.setPolicy(adminA, {
      requiredRoles: ['engineering_reviewer'],
      minDistinctApprovers: 1,
      expectedRevision: null,
      idempotencyKey: 'idemp-policy-0002',
    })).rejects.toThrow(/concurrently/i);

    // Admin self-grant refused.
    await expect(service.assignRole(adminA, {
      targetAccountId: 'admin-a',
      roles: ['release_manager'],
      expectedRevision: null,
      idempotencyKey: 'idemp-self-grant-1',
    })).rejects.toThrow(/themselves/i);

    // Tenant B cannot see Tenant A's policy.
    expect(await service.getPolicy(adminB)).toBeNull();
    expect(auditEvents.map((e) => e.eventType)).toEqual(['ROLE_POLICY_UPDATED']);
  });

  async function configured() {
    const made = makeService(new Set(['tenant-A:admin-a']));
    const { service } = made;
    await service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer', 'release_manager'], minDistinctApprovers: 2, expectedRevision: null, idempotencyKey: 'idemp-pol-main-01' });
    await service.assignRole(adminA, { targetAccountId: 'bob', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: 'idemp-assign-bob-1' });
    const carolGrant = await service.assignRole(adminA, { targetAccountId: 'carol', roles: ['release_manager'], expectedRevision: null, idempotencyKey: 'idemp-assign-carol-1' });
    const dave = await service.assignRole(adminA, { targetAccountId: 'dave', roles: ['engineering_reviewer', 'release_manager'], expectedRevision: null, idempotencyKey: 'idemp-assign-dave-1' });
    return { ...made, carolGrant, dave };
  }
  const subjectA = { revision: 1, subject: 'plan:11111111-2222-3333-4444-555555555555', bindingDigest: BINDING_A, proposedBy: 'alice', tenantId: 'tenant-A', projectKeys: ['TGEXEC'], projectIds: ['918273'] };
  const bob: GovernanceActor = { tenantId: 'tenant-A', accountId: 'bob' };
  const carol: GovernanceActor = { tenantId: 'tenant-A', accountId: 'carol' };
  const dave: GovernanceActor = { tenantId: 'tenant-A', accountId: 'dave' };
  const alice: GovernanceActor = { tenantId: 'tenant-A', accountId: 'alice' };
  const mallory: GovernanceActor = { tenantId: 'tenant-A', accountId: 'mallory' };

  it('authorizes only from approvals each approver recorded themselves; a caller cannot assert approvals for others', async () => {
    const { service, auditEvents } = await configured();
    // Regression (RC audit): the verify call takes no approval list at all, so forged entries have nowhere to go.
    const forged = await service.verifyApprovals(mallory, { ...subjectA, approvals: [{ id: 'x', accountId: 'bob', role: 'engineering_reviewer', decision: 'approved', at: NOW_ISO, expiresAt: '2026-12-21T10:00:00.000Z', bindingDigest: BINDING_A }] } as any);
    expect(forged.serverAuthorizationVerified).toBe(false);
    expect(forged.missingRoles).toEqual(['engineering_reviewer', 'release_manager']);

    await expect(service.recordApproval(mallory, subjectA, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-mallory-1' })).rejects.toMatchObject({ code: 'ROLE_NOT_GRANTED' });
    await expect(service.recordApproval(alice, subjectA, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-alice-1' })).rejects.toMatchObject({ code: 'SELF_APPROVAL_NOT_ALLOWED' });
    await expect(service.recordApproval(bob, subjectA, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-bob-wrong' })).rejects.toMatchObject({ code: 'ROLE_NOT_GRANTED' });
    await expect(service.recordApproval(bob, subjectA, { role: 'qa_reviewer' as any, decision: 'approved', idempotencyKey: 'idemp-bob-qa-1' })).rejects.toMatchObject({ code: 'ROLE_NOT_REQUIRED' });
    await expect(service.recordApproval(bob, { ...subjectA, bindingDigest: 'not-a-digest' }, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-bob-bad' })).rejects.toMatchObject({ code: 'INVALID_SUBJECT' });

    const first = await service.recordApproval(bob, subjectA, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-bob-1' });
    expect(first).toMatchObject({ accountId: 'bob', recordedBy: 'bob', bindingDigest: BINDING_A });
    await expect(service.recordApproval(bob, subjectA, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-bob-1' })).rejects.toMatchObject({ code: 'REPLAY_DETECTED' });
    expect((await service.verifyApprovals(mallory, subjectA)).status).toBe('PENDING_APPROVAL');
    await service.recordApproval(carol, subjectA, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-carol-1' });
    const ok = await service.verifyApprovals(mallory, subjectA);
    expect(ok).toMatchObject({ serverAuthorizationVerified: true, status: 'AUTHORIZED', distinctApprovers: ['bob', 'carol'] });

    // Other tenants and other subjects see nothing.
    await expect(service.verifyApprovals({ tenantId: 'tenant-B', accountId: 'bob' }, subjectA)).rejects.toMatchObject({ code: 'TENANT_MISMATCH' });
    expect((await service.verifyApprovals({ tenantId: 'tenant-B', accountId: 'bob' }, { ...subjectA, tenantId: 'tenant-B' })).violations[0].code).toBe('POLICY_NOT_CONFIGURED');
    expect((await service.verifyApprovals(mallory, { ...subjectA, subject: 'plan:other' })).serverAuthorizationVerified).toBe(false);
    expect(auditEvents.map((e) => e.eventType).filter((t) => t.startsWith('ROLE_APPROVAL'))).toEqual(['ROLE_APPROVAL_RECORDED', 'ROLE_APPROVAL_RECORDED']);
  });

  it('withdraws on changed evidence, expiry, approval withdrawal, role revocation and dual roles', async () => {
    const { service, carolGrant } = await configured();
    await service.recordApproval(bob, subjectA, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-bob-1' });
    await service.recordApproval(carol, subjectA, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-carol-1' });
    expect((await service.verifyApprovals(bob, subjectA)).status).toBe('AUTHORIZED');
    // The subject's server digest changed: stored approvals are stale.
    expect((await service.verifyApprovals(bob, { ...subjectA, bindingDigest: BINDING_B })).status).toBe('WITHDRAWN_STALE');

    // Expiry: 25 h later the 24 h approvals no longer count.
    const later = new ServerMultiRoleGovernanceService((service as any).repository, (service as any).authority, () => NOW_MS + 25 * 3_600_000);
    expect((await later.verifyApprovals(bob, subjectA)).status).toBe('EXPIRED');

    // An approver withdraws their own approval; re-approving restores it.
    await service.recordApproval(carol, subjectA, { role: 'release_manager', decision: 'revoked', idempotencyKey: 'idemp-carol-2' });
    expect((await service.verifyApprovals(bob, subjectA)).serverAuthorizationVerified).toBe(false);
    await service.recordApproval(carol, subjectA, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-carol-3' });
    expect((await service.verifyApprovals(bob, subjectA)).serverAuthorizationVerified).toBe(true);

    // Revoking Carol's role assignment blocks immediately.
    await service.revokeRole(adminA, { targetAccountId: 'carol', reason: 'Role change', expectedRevision: carolGrant.revision, idempotencyKey: 'idemp-revoke-carol-1' });
    const afterRevoke = await service.verifyApprovals(bob, subjectA);
    expect(afterRevoke.serverAuthorizationVerified).toBe(false);
    expect(afterRevoke.violations.map((v) => v.code)).toContain('ROLE_NOT_ASSIGNED');
    await expect(service.recordApproval(carol, subjectA, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-carol-4' })).rejects.toMatchObject({ code: 'ROLE_NOT_GRANTED' });

    // One person holding both roles cannot satisfy both.
    const subjectD = { ...subjectA, subject: 'governance:decision-dual' };
    await service.recordApproval(dave, subjectD, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-dave-1' });
    await service.recordApproval(dave, subjectD, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-dave-2' });
    const dual = await service.verifyApprovals(bob, subjectD);
    expect(dual.status).toBe('BLOCKED_CONFLICT');
    expect(dual.violations.map((v) => v.code)).toContain('DUAL_ROLE_CONFLICT');
  });

  it('gates existing paths only when a policy exists, and loads subject facts only then', async () => {
    const empty = makeService(new Set(['tenant-A:admin-a']));
    const load = vi.fn(async () => subjectA);
    expect(await empty.service.requireAuthorized(bob, load)).toEqual({ enforced: false, result: null });
    expect(load).not.toHaveBeenCalled();

    const { service } = await configured();
    await expect(service.requireAuthorized(bob, load)).rejects.toMatchObject({ code: 'MULTIROLE_APPROVAL_REQUIRED' });
    await expect(service.requireAuthorized(bob, async () => ({ ...subjectA, proposedBy: '' }))).rejects.toMatchObject({ code: 'INVALID_SUBJECT' });
    await service.recordApproval(bob, subjectA, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'idemp-bob-1' });
    await service.recordApproval(carol, subjectA, { role: 'release_manager', decision: 'approved', idempotencyKey: 'idemp-carol-1' });
    expect((await service.requireAuthorized(bob, load)).enforced).toBe(true);
  });

  it('verifies the multi-role audit chain and detects edited, deleted, extra and moved-head tampering', async () => {
    const fresh = async () => {
      const { rows, service } = makeCasStorage();
      seedSubject(rows, subjectA);
      await service.setPolicy(adminA, { requiredRoles: ['qa_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'policy-key-1' });
      await service.assignRole(adminA, { targetAccountId: 'bob', roles: ['qa_reviewer'], expectedRevision: null, idempotencyKey: 'assign-bob-1' });
      await service.recordApproval(bob, subjectA, { role: 'qa_reviewer', decision: 'approved', idempotencyKey: 'approve-bob-1' });
      const eventKeys = [...rows.entries()].filter(([, v]) => v.recordType === 'role-event').sort((a, b) => a[1].sequence - b[1].sequence).map(([k]) => k);
      const headKey = [...rows.entries()].find(([, v]) => v.recordType === 'role-head')![0];
      return { service, rows, eventKeys, headKey };
    };
    const clean = await fresh();
    expect(await clean.service.verifyAuditChain(adminA)).toMatchObject({ chain: 'multi-role', valid: true, complete: true, sequence: 3, verifiedThrough: 3 });
    await expect(clean.service.verifyAuditChain(bob)).rejects.toMatchObject({ code: 'TENANT_ADMIN_REQUIRED' });

    const edited = await fresh(); edited.rows.get(edited.eventKeys[1]).payload.actorAccountId = 'mallory';
    expect(await edited.service.verifyAuditChain(adminA)).toMatchObject({ valid: false, complete: false, verifiedThrough: 1 });

    const deleted = await fresh(); deleted.rows.delete(deleted.eventKeys[1]);
    expect((await deleted.service.verifyAuditChain(adminA)).valid).toBe(false);

    const extra = await fresh(); const copy = structuredClone(extra.rows.get(extra.eventKeys[2])); copy.sequence = 4; copy.payload.sequence = 4;
    extra.rows.set(extra.eventKeys[2].replace(/\d{12}$/, '000000000004'), copy);
    expect(await extra.service.verifyAuditChain(adminA)).toMatchObject({ valid: false, issue: expect.stringMatching(/beyond the recorded head/) });

    const moved = await fresh(); const head = moved.rows.get(moved.headKey); head.eventHash = 'f'.repeat(64); head.payload.headHash = 'f'.repeat(64);
    expect((await moved.service.verifyAuditChain(adminA)).valid).toBe(false);

    const shortened = await fresh(); const h = shortened.rows.get(shortened.headKey); h.sequence = 2; h.payload.sequence = 2; h.eventHash = shortened.rows.get(shortened.eventKeys[1]).eventHash; h.payload.headHash = h.eventHash;
    // A consistent truncation of the tail is visible only because records extend beyond the head.
    expect(await shortened.service.verifyAuditChain(adminA)).toMatchObject({ valid: false, issue: expect.stringMatching(/beyond the recorded head/) });
  });

  it('keeps its audit chain out of the decision ledger partition (Forge storage adapter)', async () => {
    const { rows, service } = makeCasStorage();
    seedSubject(rows, subjectA);
    await service.setPolicy(adminA, { requiredRoles: ['qa_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'policy-key-1' });
    await service.assignRole(adminA, { targetAccountId: 'bob', roles: ['qa_reviewer'], expectedRevision: null, idempotencyKey: 'assign-bob-1' });
    await service.recordApproval(bob, subjectA, { role: 'qa_reviewer', decision: 'approved', idempotencyKey: 'approve-bob-1' });
    const types = [...rows.values()].map((row) => row.recordType);
    // Regression (RC audit): these used recordType 'event' with their own sequence 1, colliding with the decision ledger.
    expect(types).not.toContain('event');
    expect(types).not.toContain('head');
    expect(types.filter((type) => type === 'role-event')).toHaveLength(3);
    expect([...rows.values()].find((row) => row.recordType === 'role-head').sequence).toBe(3);
    expect((await service.verifyApprovals(bob, subjectA)).status).toBe('AUTHORIZED');
  });

  it('binds approvals to tenant, project, policy version and approvalDigest, and refuses duplicate standing approvals', async () => {
    const { rows, service } = makeCasStorage();
    const { canonicalDigest } = await import('../../../../src/governance/core');
    const digestOf = (a: Record<string, unknown>) => {
      const { approvalDigest: _ignored, ...rest } = a;
      return canonicalDigest({ schemaVersion: 'king-server-multirole.1.0.0', ...rest, projectKeys: [...(rest.projectKeys as string[])].sort(), projectIds: [...(rest.projectIds as string[])].sort() });
    };
    const policy1 = await service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer', 'qa_reviewer'], minDistinctApprovers: 2, conflictGroups: [['engineering_reviewer', 'qa_reviewer']], expectedRevision: null, idempotencyKey: 'hardening-pol-001' });
    const replace = async (current: ServerRolePolicy, rules: { requiredRoles: ServerRolePolicy['requiredRoles']; minDistinctApprovers: number; conflictGroups?: ServerRolePolicy['conflictGroups'] }) => {
      const proposal = await service.proposePolicyTransition(adminA, { action: 'replace', rules, expectedRevision: current.revision, expectedPolicyDigest: current.policyDigest, idempotencyKey: `replace-request-${current.revision}` });
      return service.confirmPolicyTransition({ ...adminA, accountId: 'admin-a-peer' }, { confirm: true, expectedTransitionRevision: proposal.revision, confirmationDigest: proposal.confirmationDigest, idempotencyKey: `replace-confirm-${current.revision}` });
    };
    await service.assignRole(adminA, { targetAccountId: 'bob', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: 'hardening-bob-001' });
    await service.assignRole(adminA, { targetAccountId: 'carol', roles: ['qa_reviewer'], expectedRevision: null, idempotencyKey: 'hardening-carol-01' });
    await service.assignRole(adminA, { targetAccountId: 'eve', roles: ['engineering_reviewer', 'qa_reviewer'], expectedRevision: null, idempotencyKey: 'hardening-eve-001' });

    const boundSubject = { ...subjectA, tenantId: 'tenant-A', projectKeys: ['TGEXEC'], projectIds: ['918273'], subjectExpiresAt: '2026-12-20T18:00:00.000Z' };
    seedSubject(rows, boundSubject);
    const bobApproval = await service.recordApproval(bob, boundSubject, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-b01' });
    // 1. Exact tenant, subject, project, policy version/digest, approvalDigest, and subject-capped expiry.
    expect(bobApproval).toMatchObject({ tenantId: 'tenant-A', subject: boundSubject.subject, projectKeys: ['TGEXEC'], projectIds: ['918273'], policyRevision: policy1.revision, policyDigest: policy1.policyDigest, expiresAt: '2026-12-20T18:00:00.000Z' });
    expect(bobApproval.approvalDigest).toMatch(/^[a-f0-9]{64}$/);
    const auditEvent = [...rows.values()].find((r) => r.recordType === 'role-event' && r.payload.eventType === 'ROLE_APPROVAL_RECORDED');
    expect(auditEvent.payload.policyVersion).toContain(`p${policy1.revision}:${policy1.policyDigest.slice(0, 12)}`);

    // 2. Expired subject refuses new approval.
    await expect(service.recordApproval(carol, { ...boundSubject, subject: 'governance:expired-subj', subjectExpiresAt: '2026-12-20T11:00:00.000Z' }, { role: 'qa_reviewer', decision: 'approved', idempotencyKey: 'hardening-exp-001' })).rejects.toMatchObject({ code: 'DECISION_EXPIRED' });

    // 3. Duplicate standing approval with a fresh idempotencyKey is refused (prevents maxApprovals exhaustion).
    await expect(service.recordApproval(bob, boundSubject, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-b02' })).rejects.toMatchObject({ code: 'DUPLICATE_STANDING_APPROVAL' });

    // 4. Policy update invalidates prior-revision approvals (WITHDRAWN_STALE / POLICY_VERSION_MISMATCH).
    await service.recordApproval(carol, boundSubject, { role: 'qa_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-c01' });
    const verified1 = await service.verifyApprovals(bob, boundSubject);
    expect(verified1).toMatchObject({ serverAuthorizationVerified: true, subject: boundSubject.subject, tenantId: 'tenant-A', projectKeys: ['TGEXEC'], projectIds: ['918273'], bindingDigest: BINDING_A, policyRevision: policy1.revision, policyDigest: policy1.policyDigest });
    expect(verified1.recorded[0]).toMatchObject({ bindingDigest: BINDING_A, policyRevision: policy1.revision, policyDigest: policy1.policyDigest, current: true });

    const policy2 = await replace(policy1, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 2, conflictGroups: [['engineering_reviewer', 'qa_reviewer']] });
    const afterPolicyChange = await service.verifyApprovals(bob, boundSubject);
    expect(afterPolicyChange.serverAuthorizationVerified).toBe(false);
    expect(afterPolicyChange.status).toBe('WITHDRAWN_STALE');
    expect(afterPolicyChange.violations.map((v) => v.code)).toContain('POLICY_VERSION_MISMATCH');

    // 5. Re-approval under a new policy revision succeeds, and project-scope mismatch fails closed.
    const policy3 = await service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer', 'qa_reviewer'], minDistinctApprovers: 2, conflictGroups: [['engineering_reviewer', 'qa_reviewer']], expectedRevision: 2, idempotencyKey: 'hardening-pol-003' });
    expect(policy2.revision).toBe(2);
    await service.recordApproval(bob, boundSubject, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-b03' });
    const carolRe = await service.recordApproval(carol, boundSubject, { role: 'qa_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-c03' });
    expect((await service.verifyApprovals(bob, boundSubject)).serverAuthorizationVerified).toBe(true);
    const wrongProject = await service.verifyApprovals(bob, { ...boundSubject, projectIds: ['999999'] });
    expect(wrongProject.status).toBe('BLOCKED_POLICY');
    expect(wrongProject.violations.map((v) => v.code)).toContain('PROJECT_SCOPE_MISMATCH');
    expect(policy3.revision).toBe(3);

    // 6. Removed role (qa_reviewer) must NOT count toward minDistinctApprovers even with valid digest binding.
    const policy4 = await replace(policy3, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 2 });
    const nonReqSubj = { ...boundSubject, subject: 'governance:decision-nonreq' };
    seedSubject(rows, nonReqSubj);
    await service.recordApproval(bob, nonReqSubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-b04' });
    const nonReqKey = [...rows.keys()].find((k) => rows.get(k).recordType === 'role-approvals' && rows.get(k).payload.subject === nonReqSubj.subject)!;
    const carolNonReqBody = { ...structuredClone(carolRe), id: 'carol-nonreq-01', subject: nonReqSubj.subject, policyRevision: policy4.revision, policyDigest: policy4.policyDigest };
    delete (carolNonReqBody as any).supersedesId;
    const carolNonReq = { ...carolNonReqBody, approvalDigest: digestOf(carolNonReqBody) };
    rows.get(nonReqKey).payload.approvals.push(carolNonReq);
    const nonReqResult = await service.verifyApprovals(bob, nonReqSubj);
    expect(nonReqResult.distinctApprovers).toEqual(['bob']);
    expect(nonReqResult.serverAuthorizationVerified).toBe(false);
    expect(nonReqResult.recorded.find((r) => r.accountId === 'carol')?.current).toBe(false);

    // 7. Conflict group blocks actor who holds both conflicting roles in active assignment.
    const eve: GovernanceActor = { tenantId: 'tenant-A', accountId: 'eve' };
    await replace(policy4, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, conflictGroups: [['engineering_reviewer', 'qa_reviewer']] });
    const conflictSubj = { ...boundSubject, subject: 'governance:decision-conflict-group' };
    seedSubject(rows, conflictSubj);
    await service.recordApproval(eve, conflictSubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-e01' });
    const conflictResult = await service.verifyApprovals(eve, conflictSubj);
    expect(conflictResult.status).toBe('BLOCKED_CONFLICT');
    expect(conflictResult.violations.map((v) => v.code)).toContain('CONFLICT_GROUP_VIOLATION');

    // 8. Legacy approval (missing all new binding fields) fails closed; re-approval replaces it cleanly.
    const legacySubj = { ...boundSubject, subject: 'governance:decision-legacy' };
    seedSubject(rows, legacySubj);
    await service.recordApproval(bob, legacySubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-b05' });
    const legacyKey = [...rows.keys()].find((k) => rows.get(k).recordType === 'role-approvals' && rows.get(k).payload.subject === legacySubj.subject)!;
    const legacyRow = rows.get(legacyKey);
    for (const field of ['policyRevision', 'policyDigest', 'assignmentRevision', 'approvalDigest', 'tenantId', 'subject', 'projectKeys', 'projectIds']) delete legacyRow.payload.approvals[0][field];
    const legacyResult = await service.verifyApprovals(bob, legacySubj);
    expect(legacyResult.serverAuthorizationVerified).toBe(false);
    expect(legacyResult.status).toBe('WITHDRAWN_STALE');
    expect(legacyResult.violations.map((v) => v.code)).toContain('APPROVAL_BINDING_INCOMPLETE');
    await service.recordApproval(bob, legacySubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'hardening-app-b05-re' });
    expect((await service.verifyApprovals(bob, legacySubj)).serverAuthorizationVerified).toBe(true);

    // 9. Tampered decision, recordedBy, partial binding, digest, cross-actor supersedesId, and policyDigest all fail closed.
    const makeTampered = async (name: string, mutate: (arr: any[]) => void) => {
      const s = { ...boundSubject, subject: `governance:tamper-${name}` };
      seedSubject(rows, s);
      await service.recordApproval(bob, s, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: `hardening-t-${name}` });
      const k = [...rows.keys()].find((key) => rows.get(key).recordType === 'role-approvals' && rows.get(key).payload.subject === s.subject)!;
      mutate(rows.get(k).payload.approvals);
      const res = await service.verifyApprovals(bob, s);
      expect(res.serverAuthorizationVerified, name).toBe(false);
      expect(res.status, name).toBe('BLOCKED_POLICY');
      return res;
    };
    expect((await makeTampered('decision', (a) => { a[0].decision = 'forged'; })).violations.map((v) => v.code)).toContain('INVALID_DECISION');
    expect((await makeTampered('recorder', (a) => { a[0].recordedBy = 'mallory'; })).violations.map((v) => v.code)).toContain('APPROVAL_INTEGRITY_INVALID');
    expect((await makeTampered('partial', (a) => { delete a[0].approvalDigest; })).violations.map((v) => v.code)).toContain('APPROVAL_INTEGRITY_INVALID');
    expect((await makeTampered('digest', (a) => { a[0].bindingDigest = BINDING_B; })).violations.map((v) => v.code)).toContain('APPROVAL_INTEGRITY_INVALID');
    expect((await makeTampered('role', (a) => { a[0].role = 'super_admin'; })).violations.map((v) => v.code)).toContain('INVALID_ROLE');
    expect((await makeTampered('supersedes', (a) => {
      const bad = { ...structuredClone(a[0]), id: 'cross-actor-sup-01', accountId: 'carol', recordedBy: 'carol', supersedesId: a[0].id };
      a.push({ ...bad, approvalDigest: digestOf(bad) });
    })).violations.map((v) => v.code)).toContain('INVALID_SUPERSEDES');
    expect((await makeTampered('cycle', (a) => {
      a[0].supersedesId = 'cycle-b';
      a[0].approvalDigest = digestOf(a[0]);
      const b = { ...structuredClone(a[0]), id: 'cycle-b', supersedesId: a[0].id };
      a.push({ ...b, approvalDigest: digestOf(b) });
    })).violations.map((v) => v.code)).toContain('INVALID_SUPERSEDES');

    // Tampered stored policyDigest fails closed with POLICY_CORRUPTED.
    const polKey = [...rows.keys()].find((k) => rows.get(k).recordType === 'role-policy')!;
    rows.get(polKey).payload.minDistinctApprovers = 2;
    const polTampered = await service.verifyApprovals(bob, boundSubject);
    expect(polTampered.status).toBe('BLOCKED_POLICY');
    expect(polTampered.violations.map((v) => v.code)).toContain('POLICY_CORRUPTED');
  });

  function makeCasStorage() {
    const rows = new Map<string, any>();
    const checkCond = (key: string, cond: any) => {
      if (!cond) return true;
      const cur = rows.get(key);
      return cond.filters().every((rule: any) => {
        const field = rule.property;
        if (rule?.condition === 'NOT_EXISTS') return !cur || cur[field] === undefined;
        if (rule?.condition === 'EQUAL_TO') return Boolean(cur) && cur[field] === rule.values?.[0];
        throw new Error(`Unsupported CAS condition for ${key}.${field}: ${JSON.stringify(rule)}`);
      });
    };
    const storage: any = {
      entity: () => ({
        get: async (key: string) => (rows.has(key) ? structuredClone(rows.get(key)) : undefined),
        query: () => {
          let part: string[] = []; let after = -1; let max = 100;
          const q: any = {
            index: (_n: string, o: any) => { part = o.partition; return q; },
            where: (c: any) => { after = c.values?.[0] ?? -1; return q; },
            sort: () => q,
            limit: (n: number) => { max = n; return q; },
            getMany: async () => {
              const all = [...rows.entries()]
                .filter(([, v]) => v.tenantId === part[0] && v.recordType === part[1] && v.sequence > after)
                .sort((a, b) => a[1].sequence - b[1].sequence)
                .map(([key, value]) => ({ key, value: structuredClone(value) }));
              return { results: all.slice(0, max), nextCursor: all.length > max ? 'more' : undefined };
            },
          };
          return q;
        },
      }),
      transact: () => {
        const ops: Array<{ key: string; value?: any; conditions: any; readOnly?: boolean }> = [];
        const t: any = {
          set: (key: string, value: any, opts?: any) => { ops.push({ key, value: structuredClone(value), conditions: opts?.conditions }); return t; },
          check: (key: string, opts: any) => { ops.push({ key, conditions: opts.conditions, readOnly: true }); return t; },
          execute: async () => {
            for (const op of ops) {
              if (!checkCond(op.key, op.conditions)) throw new Error(`CAS condition failed for ${op.key}`);
            }
            for (const op of ops) if (!op.readOnly) rows.set(op.key, op.value);
          },
        };
        return t;
      },
    };
    const service = new ServerMultiRoleGovernanceService(new ForgeMultiRoleRepository(storage), {
      hasGlobalAdminPermission: async a => ['admin-a', 'admin-a-peer'].includes(a.accountId),
      canManagePolicyLifecycle: () => true,
      isOtherCurrentGlobalAdmin: async (_actor, account) => account === 'admin-a',
    }, () => NOW_MS);
    return { rows, service };
  }

  it('rejects excess conflict groups instead of silently truncating', async () => {
    const { service } = makeCasStorage();
    const seventeenGroups = Array.from({ length: 17 }, () => ['engineering_reviewer', 'qa_reviewer'] as ['engineering_reviewer', 'qa_reviewer']);
    await expect(service.setPolicy(adminA, {
      requiredRoles: ['engineering_reviewer'],
      minDistinctApprovers: 1,
      conflictGroups: seventeenGroups,
      expectedRevision: null,
      idempotencyKey: 'final-pol-excess-01',
    })).rejects.toMatchObject({ code: 'INVALID_POLICY' });
  });

  it('preserves exact project key and id pairing in approvals and verification', async () => {
    const { rows, service } = makeCasStorage();
    await service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'final-pol-pair-01' });
    await service.assignRole(adminA, { targetAccountId: 'bob', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: 'final-bob-pair-01' });
    const multiSubj = {
      revision: 1,
      subject: 'plan:22222222-2222-3333-4444-555555555555',
      bindingDigest: BINDING_A,
      proposedBy: 'alice',
      tenantId: 'tenant-A',
      projectKeys: ['BETA', 'ALPHA'],
      projectIds: ['100', '200'],
    };
    seedSubject(rows, multiSubj);
    const pairedApproval = await service.recordApproval(bob, multiSubj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'final-pair-001' });
    expect(pairedApproval.projectKeys).toEqual(['ALPHA', 'BETA']);
    expect(pairedApproval.projectIds).toEqual(['200', '100']);
    const swappedCheck = await service.verifyApprovals(bob, { ...multiSubj, projectKeys: ['ALPHA', 'BETA'], projectIds: ['100', '200'] });
    expect(swappedCheck.serverAuthorizationVerified).toBe(false);
    expect(swappedCheck.status).toBe('BLOCKED_POLICY');
    expect(swappedCheck.violations.map((v) => v.code)).toContain('PROJECT_SCOPE_MISMATCH');
  });

  it('verifies role assignment digest and schema on read in evaluate() and recordApproval()', async () => {
    const { rows, service } = makeCasStorage();
    await service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'final-pol-asg-01' });
    await service.assignRole(adminA, { targetAccountId: 'bob', roles: ['engineering_reviewer'], expectedRevision: null, idempotencyKey: 'final-bob-asg-01' });
    const subj = { ...subjectA, subject: 'governance:assign-check' };
    seedSubject(rows, subj);
    await service.recordApproval(bob, subj, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'final-app-asg-01' });
    const assignKey = [...rows.keys()].find((k) => rows.get(k).recordType === 'role-assignment')!;
    const originalAssign = structuredClone(rows.get(assignKey));
    rows.get(assignKey).payload.roles = ['engineering_reviewer', 'executive_approver'];
    const badAssignEval = await service.verifyApprovals(bob, subj);
    expect(badAssignEval.serverAuthorizationVerified).toBe(false);
    expect(badAssignEval.status).toBe('BLOCKED_POLICY');
    expect(badAssignEval.violations.map((v) => v.code)).toContain('ASSIGNMENT_CORRUPTED');
    await expect(service.recordApproval(bob, { ...subj, subject: 'governance:assign-tampered' }, { role: 'engineering_reviewer', decision: 'approved', idempotencyKey: 'final-assign-t01' })).rejects.toMatchObject({ code: 'ASSIGNMENT_CORRUPTED' });
    rows.set(assignKey, structuredClone(originalAssign));
    rows.get(assignKey).payload.schemaVersion = 'forged-version';
    expect((await service.verifyApprovals(bob, subj)).violations.map((v) => v.code)).toContain('ASSIGNMENT_CORRUPTED');
    rows.set(assignKey, structuredClone(originalAssign));
    rows.get(assignKey).payload.grantedBy = 'bob';
    expect((await service.verifyApprovals(bob, subj)).violations.map((v) => v.code)).toContain('ASSIGNMENT_CORRUPTED');
  });

  it('verifies policy integrity on getPolicy() read', async () => {
    const { rows, service } = makeCasStorage();
    await service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'final-pol-int-01' });
    const polKey = [...rows.keys()].find((k) => rows.get(k).recordType === 'role-policy')!;
    rows.get(polKey).payload.minDistinctApprovers = 2;
    await expect(service.getPolicy(bob)).rejects.toMatchObject({ code: 'POLICY_CORRUPTED' });
  });

  it('enforces atomic CAS conditions inside ForgeMultiRoleRepository tests', async () => {
    const { service } = makeCasStorage();
    const race = await Promise.allSettled([
      service.setPolicy(adminA, { requiredRoles: ['engineering_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'final-cas-pol-01' }),
      service.setPolicy(adminA, { requiredRoles: ['qa_reviewer'], minDistinctApprovers: 1, expectedRevision: null, idempotencyKey: 'final-cas-pol-02' }),
    ]);
    expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await service.getPolicy(adminA))?.revision).toBe(1);
    expect((await service.verifyAuditChain(adminA))).toMatchObject({ valid: true, complete: true, sequence: 1 });
  });
});

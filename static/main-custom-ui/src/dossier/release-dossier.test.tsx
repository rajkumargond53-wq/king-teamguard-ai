import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImmuneEvidenceProvider, useImmuneEvidence } from '../immune/EvidenceSignals';
import {
  DISABLED_REMOTE_LINK_DISCOVERY,
  DISCOVERY_LIMITS,
  extractConfluenceCandidates,
  parseConfluencePageLink,
} from './confluence-discovery';
import { buildUnifiedReleaseDossier } from './release-dossier';
import { UnifiedReleaseDossier, type DossierApi } from './UnifiedReleaseDossier';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import { receiptSemanticDigest } from '../../../../src/receipt-equivalence';
import type { DecisionAnalysisResponseV1 } from '../types';

afterEach(() => cleanup());

const TENANT = 'one-atlas-iytd';
const SITE_HOST = 'one-atlas-iytd.atlassian.net';
const NOW = '2026-12-20T14:00:00.000Z';
const CAPTURED = '2026-12-20T13:30:00.000Z';
const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const H3 = 'c'.repeat(64);
const H4 = 'd'.repeat(64);
const H5 = 'e'.repeat(64);

const ANALYSIS = {
  state: 'complete',
  capturedAt: CAPTURED,
  inputHash: H1,
  retrieval: { state: 'complete' },
} as unknown as DecisionAnalysisResponseV1;

const RECEIPT = {
  mathematicalResultHash: H2,
  graphSnapshotSha256: H3,
} as unknown as MathReceiptV1;

function BindScope({ scope }: { scope: string }) {
  const { bind } = useImmuneEvidence();
  useEffect(() => { bind(scope); }, [bind, scope]);
  return null;
}

function SignalProbe() {
  const { signals } = useImmuneEvidence();
  return <pre data-testid="signal-probe">{JSON.stringify(signals)}</pre>;
}

describe('Phase A — Bounded Confluence remote-link discovery', () => {
  it('accepts valid same-host Confluence URLs, strips query secrets, and rejects foreign/unsafe links', () => {
    const okSpace = parseConfluencePageLink(
      `https://${SITE_HOST}/wiki/spaces/REL/pages/123456/Release+Notes?token=secret#frag`,
      SITE_HOST,
      new Set(['REL']),
    );
    expect(okSpace).toEqual({
      pageId: '123456',
      spaceKey: 'REL',
      canonicalUrl: `https://${SITE_HOST}/wiki/spaces/REL/pages/123456`,
    });

    const okView = parseConfluencePageLink(`https://${SITE_HOST}/wiki/pages/viewpage.action?pageId=98765&jwt=secret`, SITE_HOST);
    expect(okView).toEqual({
      pageId: '98765',
      spaceKey: null,
      canonicalUrl: `https://${SITE_HOST}/wiki/pages/viewpage.action?pageId=98765`,
    });

    // Reject foreign host, http, IP literal, userinfo, non-standard port, disallowed space, bad pageId
    expect(parseConfluencePageLink(`https://evil.example.com/wiki/spaces/REL/pages/123456`, SITE_HOST)).toBeNull();
    expect(parseConfluencePageLink(`http://${SITE_HOST}/wiki/spaces/REL/pages/123456`, SITE_HOST)).toBeNull();
    expect(parseConfluencePageLink(`https://127.0.0.1/wiki/spaces/REL/pages/123456`, '127.0.0.1')).toBeNull();
    expect(parseConfluencePageLink(`https://user@${SITE_HOST}/wiki/spaces/REL/pages/123456`, SITE_HOST)).toBeNull();
    expect(parseConfluencePageLink(`https://${SITE_HOST}:8443/wiki/spaces/REL/pages/123456`, SITE_HOST)).toBeNull();
    expect(parseConfluencePageLink(`https://${SITE_HOST}/wiki/spaces/SECRET/pages/123456`, SITE_HOST, new Set(['REL']))).toBeNull();
    expect(parseConfluencePageLink(`https://${SITE_HOST}/wiki/spaces/REL/pages/notdigits`, SITE_HOST)).toBeNull();
    expect(parseConfluencePageLink(`https://${SITE_HOST}/wiki/pages/viewpage.action?pageId=98765`, SITE_HOST, new Set(['REL']))).toBeNull();
  });

  it('enforces hard issue, link, and candidate caps and deduplicates pages', async () => {
    const manyIssues = Array.from({ length: DISCOVERY_LIMITS.maxIssues + 5 }, (_, i) => ({
      issueKey: `TGEXEC-${i + 1}`,
      links: Array.from({ length: DISCOVERY_LIMITS.maxLinksPerIssue + 5 }, (_, j) => ({
        object: {
          url: `https://${SITE_HOST}/wiki/spaces/REL/pages/${1000 + i * 100 + j}/Doc`,
          title: `Page ${i}-${j}`,
        },
      })),
    }));
    const res = extractConfluenceCandidates(manyIssues, SITE_HOST, ['REL']);
    expect(res.ok).toBe(true);
    expect(res.candidates.length).toBe(DISCOVERY_LIMITS.maxCandidates);
    expect(res.reasons.some((r) => /cap/i.test(r))).toBe(true);

    const disabled = await DISABLED_REMOTE_LINK_DISCOVERY.discover();
    expect(disabled.ok).toBe(false);
    expect(disabled.code).toBe('DISCOVERY_RESOLVER_NOT_YET_DEPLOYED');
    expect(disabled.candidates).toEqual([]);
  });
});

describe('Phase A — Unified Release Dossier orchestrator', () => {
  it('returns VERIFIED_RELEASE_DOSSIER only when every live source, binding, and server check passes', () => {
    const dossier = buildUnifiedReleaseDossier({
      expectedTenant: TENANT,
      nowIso: NOW,
      isScenario: false,
      analysis: ANALYSIS,
      receipt: RECEIPT,
      receiptVerified: true,
      immuneState: 'healthy',
      recheckState: 'current',
      confluence: {
        ok: true,
        isLiveAtlassian: true,
        tenantId: TENANT,
        pageId: '123456',
        spaceId: '999',
        pageVersion: 3,
        updatedAt: CAPTURED,
        contentSha256: H4,
      },
      recovery: { evaluated: true, planCount: 4 },
      governance: {
        policyConfigured: true,
        policyDigest: H5,
        policyRevision: 1,
        tenantId: TENANT,
        auditVerified: true,
        auditSequence: 2,
        auditHeadHash: H4,
        serverAuthorizationVerified: true,
      },
      passport: { rootDigest: H1, verdict: 'ACCEPTED' },
      serverStatus: { ok: true, projectKey: 'TGEXEC', verdict: 'VERIFIED_RELEASE_STATUS', statusDigest: H3, jiraDigest: H2, blockers: [] },
    });
    expect(dossier.verdict).toBe('VERIFIED_RELEASE_DOSSIER');
    expect(dossier.verified).toBe(true);
    expect(dossier.executionAuthorized).toBe(false);
    expect(dossier.serverAuthorizationVerified).toBe(true);
    expect(dossier.serverVerdict).toBe('VERIFIED_RELEASE_STATUS');
    expect(dossier.dossierDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('binds the page verdict to the server verdict: never above it, blocked by it, and bound into the digest', () => {
    const live = {
      expectedTenant: TENANT, nowIso: NOW, isScenario: false, analysis: ANALYSIS, receipt: RECEIPT, receiptVerified: true,
      immuneState: 'healthy' as const, recheckState: 'current',
      confluence: { ok: true, isLiveAtlassian: true, tenantId: TENANT, pageId: '123456', spaceId: '999', pageVersion: 3, updatedAt: CAPTURED, contentSha256: H4 },
      governance: { policyConfigured: true, policyDigest: H5, policyRevision: 1, tenantId: TENANT, auditVerified: true, auditSequence: 2, auditHeadHash: H4, serverAuthorizationVerified: true },
    };
    const verified = { ok: true, projectKey: 'TGEXEC', verdict: 'VERIFIED_RELEASE_STATUS', statusDigest: H3, jiraDigest: H2, blockers: [] };
    // Every page-side source verified, but no server answer: the page cannot vouch for itself.
    expect(buildUnifiedReleaseDossier({ ...live }).verdict).toBe('PARTIAL_UNVERIFIED');
    // A server PARTIAL caps the page.
    expect(buildUnifiedReleaseDossier({ ...live, serverStatus: { ...verified, verdict: 'PARTIAL_UNVERIFIED' } }).verdict).toBe('PARTIAL_UNVERIFIED');
    // A server block blocks the page.
    const blocked = buildUnifiedReleaseDossier({ ...live, serverStatus: { ...verified, verdict: 'BLOCKED_CONFLICT_OR_STALE', blockers: ['Jira snapshot is stale or has an invalid timestamp.'] } });
    expect(blocked.verdict).toBe('BLOCKED_CONFLICT_OR_STALE');
    expect(blocked.blockers.join(' ')).toMatch(/Server release status blocked: Jira snapshot is stale/);
    // A refused or digest-less answer blocks rather than passing silently.
    expect(buildUnifiedReleaseDossier({ ...live, serverStatus: { ok: false, errorCode: 'CONTEXT_UNAVAILABLE' } }).verdict).toBe('BLOCKED_CONFLICT_OR_STALE');
    expect(buildUnifiedReleaseDossier({ ...live, serverStatus: { ...verified, statusDigest: 'forged' } }).verdict).toBe('BLOCKED_CONFLICT_OR_STALE');
    // A different server receipt with no comparable semantic digest cannot be confirmed to match.
    const mismatch = buildUnifiedReleaseDossier({ ...live, serverStatus: { ...verified, jiraDigest: H5 } });
    expect(mismatch.verdict).toBe('PARTIAL_UNVERIFIED');
    expect(mismatch.missing.join(' ')).toMatch(/cannot confirm it matches/);
    // A different semantic digest from the server is a different analysis, still capped at PARTIAL.
    const fullReceipt = { ...RECEIPT, schemaVersion: '1.0.0', algorithmVersion: 'king-phase3b.1.0.0', engineVersion: 'e', normalizedInput: { capturedAt: CAPTURED, seed: 1 }, result: { state: 'complete' } } as unknown as MathReceiptV1;
    const same = buildUnifiedReleaseDossier({ ...live, receipt: fullReceipt, serverStatus: { ...verified, verdict: 'PARTIAL_UNVERIFIED', jiraDigest: H5, jiraSemanticDigest: receiptSemanticDigest(fullReceipt) } });
    expect(same.sources.find((x) => x.id === 'server')!.detail).toMatch(/Same analysis as this page/);
    expect(same.missing.join(' ')).not.toMatch(/different analysis|cannot confirm/);
    const differs = buildUnifiedReleaseDossier({ ...live, receipt: fullReceipt, serverStatus: { ...verified, jiraDigest: H5, jiraSemanticDigest: H4 } });
    expect(differs.verdict).toBe('PARTIAL_UNVERIFIED');
    expect(differs.missing.join(' ')).toMatch(/server re-read gave a different analysis/);
    // The server digest is bound: changing only it changes the dossier digest.
    const a = buildUnifiedReleaseDossier({ ...live, serverStatus: verified });
    const b = buildUnifiedReleaseDossier({ ...live, serverStatus: { ...verified, statusDigest: H1 } });
    expect(a.dossierDigest).not.toBe(b.dossierDigest);
    // Synthetic scenarios ignore any server answer and stay synthetic.
    expect(buildUnifiedReleaseDossier({ ...live, isScenario: true, serverStatus: verified }).verdict).toBe('SYNTHETIC_DEMO_ONLY');
  });

  it('withholds calibration when the history read was partial, even if the page recomputes it', () => {
    const accuracy = { state: 'computed', reason: null, digest: H4, releases: { found: 30, usable: 25 }, scores: {}, cases: [], limitations: [] };
    const history = {
      evidenceSource: 'jira-history', capturedAt: CAPTURED, retrieval: { state: 'partial', warning: 'Jira returned only part of the history.' },
      forecast: { digest: H5, coverage: { completed: 40 }, methods: { cycleTime: { state: 'computed' }, throughput: { state: 'computed' }, hybrid: { state: 'computed' } } },
      accuracy,
      // A stale page-side bundle that still claims a miscalibrated method must not be believed.
      calibration: { reports: { estimate: { state: 'reported', coverage: [{ verdict: 'too-narrow' }] } } },
    } as any;
    const d = buildUnifiedReleaseDossier({ expectedTenant: TENANT, nowIso: NOW, isScenario: false, analysis: ANALYSIS, receipt: RECEIPT, receiptVerified: true, immuneState: 'healthy', recheckState: null, confluence: null, governance: null, history });
    const hist = d.sources.find((src) => src.id === 'history')!;
    expect(hist.status).toBe('partial');
    expect(hist.detail).toMatch(/calibration withheld/);
  });

  it('never promotes synthetic data or UI-only advisory roles, and blocks cross-tenant/stale/refused evidence', () => {
    // Synthetic scenario always stays SYNTHETIC_DEMO_ONLY
    const synth = buildUnifiedReleaseDossier({
      expectedTenant: TENANT,
      nowIso: NOW,
      isScenario: true,
      analysis: ANALYSIS,
      receipt: RECEIPT,
      receiptVerified: true,
      immuneState: 'healthy',
      recheckState: 'current',
      confluence: null,
      governance: {
        policyConfigured: true,
        auditVerified: true,
        serverAuthorizationVerified: true,
        advisoryMultiRoleAuthorized: true,
      },
    });
    expect(synth.verdict).toBe('SYNTHETIC_DEMO_ONLY');
    expect(synth.verified).toBe(false);
    expect(synth.serverAuthorizationVerified).toBe(false);

    // UI-only advisory check NEVER satisfies server authorization
    const advisoryOnly = buildUnifiedReleaseDossier({
      expectedTenant: TENANT,
      nowIso: NOW,
      isScenario: false,
      analysis: ANALYSIS,
      receipt: RECEIPT,
      receiptVerified: true,
      immuneState: 'healthy',
      recheckState: 'current',
      confluence: { ok: true, isLiveAtlassian: true, tenantId: TENANT, pageId: '1', spaceId: '2', pageVersion: 1, updatedAt: CAPTURED, contentSha256: H4 },
      governance: {
        policyConfigured: true,
        auditVerified: true,
        serverAuthorizationVerified: false,
        advisoryMultiRoleAuthorized: true,
      },
    });
    expect(advisoryOnly.verdict).toBe('PARTIAL_UNVERIFIED');
    expect(advisoryOnly.verified).toBe(false);
    expect(advisoryOnly.serverAuthorizationVerified).toBe(false);

    // Cross-tenant Confluence mismatch blocks immediately
    const crossTenant = buildUnifiedReleaseDossier({
      expectedTenant: TENANT,
      nowIso: NOW,
      isScenario: false,
      analysis: ANALYSIS,
      receipt: RECEIPT,
      receiptVerified: true,
      immuneState: 'healthy',
      recheckState: 'current',
      confluence: { ok: true, isLiveAtlassian: true, tenantId: 'other-tenant', pageId: '1', spaceId: '2', pageVersion: 1, updatedAt: CAPTURED, contentSha256: H4 },
      governance: { policyConfigured: true, auditVerified: true, serverAuthorizationVerified: true },
    });
    expect(crossTenant.verdict).toBe('BLOCKED_CONFLICT_OR_STALE');
    expect(crossTenant.verified).toBe(false);
  });

  it('orchestrates existing resolvers in one click, avoids role="status" collision, and publishes Immune withdrawal on blocked evidence', async () => {
    const api: DossierApi = {
      readConfluenceReleaseEvidence: vi.fn(async () => ({
        ok: false as const,
        error: { code: 'CONFLUENCE_PAGE_STALE', message: 'Page is 7269 hours old.', retryable: false },
      })),
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: null })),
      verifyMultiRoleAuditLedger: vi.fn(async () => ({ ok: true as const, data: { valid: true, complete: true, sequence: 0, headHash: '0'.repeat(64) } })),
    };

    render(
      <ImmuneEvidenceProvider>
        <BindScope scope="scope-dossier" />
        <UnifiedReleaseDossier
          scope="scope-dossier"
          expectedTenant={TENANT}
          isScenario={false}
          analysis={ANALYSIS}
          receipt={RECEIPT}
          receiptVerified
          immuneState="healthy"
          recheckState="current"
          api={api}
        />
        <SignalProbe />
      </ImmuneEvidenceProvider>,
    );

    const panel = screen.getByTestId('unified-release-dossier');
    fireEvent.click(panel.querySelector('summary')!);
    expect(panel.querySelector('[role="status"]')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('123456'), { target: { value: '2523162' } });
    fireEvent.change(screen.getByPlaceholderText('98765'), { target: { value: '2523144' } });
    fireEvent.click(screen.getByRole('button', { name: 'Build unified dossier' }));

    await waitFor(() => expect(screen.getByTestId('unified-dossier-verdict').textContent).toMatch(/Blocked/));
    expect(api.readConfluenceReleaseEvidence).toHaveBeenCalledWith({ pageId: '2523162', allowedSpaceIds: ['2523144'] });
    expect(api.getMultiRolePolicy).toHaveBeenCalledTimes(1);
    expect(api.verifyMultiRoleAuditLedger).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('signal-probe').textContent).toMatch(/CONFLUENCE_PAGE_STALE/);
  });

  it('asks the server for the same project, seed, deadline and page, and shows the server verdict', async () => {
    const getAuthoritativeReleaseStatus = vi.fn(async () => ({ ok: true as const, data: {
      ok: true, verdict: 'PARTIAL_UNVERIFIED', statusDigest: H3, jira: { digest: H2 }, blockers: [],
    } }));
    const api: DossierApi = {
      readConfluenceReleaseEvidence: vi.fn(async () => ({ ok: true as const, data: { isLiveAtlassian: true, tenantId: TENANT, pageId: '2523162', spaceId: '2523144', pageVersion: 2, updatedAt: CAPTURED, contentSha256: H4 } as any })),
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: null })),
      verifyMultiRoleAuditLedger: vi.fn(async () => ({ ok: true as const, data: { valid: true, complete: true, sequence: 0, headHash: '0'.repeat(64) } })),
      getAuthoritativeReleaseStatus: getAuthoritativeReleaseStatus as any,
    };
    const analysis = { ...ANALYSIS, evidence: { deadline: '2027-02-15T23:59:59.000Z', issues: [{ key: 'TGEXEC-1' }] } } as unknown as DecisionAnalysisResponseV1;
    const receipt = { ...RECEIPT, normalizedInput: { seed: 314159 } } as unknown as MathReceiptV1;
    render(
      <ImmuneEvidenceProvider>
        <UnifiedReleaseDossier scope="s" expectedTenant={TENANT} isScenario={false} analysis={analysis} receipt={receipt} receiptVerified
          immuneState="healthy" recheckState="current" projectKeys={['TGEXEC']} seed={1} deadline="2027-01-01" api={api} />
      </ImmuneEvidenceProvider>,
    );
    fireEvent.click(screen.getByTestId('unified-release-dossier').querySelector('summary')!);
    fireEvent.change(screen.getByPlaceholderText('123456'), { target: { value: '2523162' } });
    fireEvent.change(screen.getByPlaceholderText('98765'), { target: { value: '2523144' } });
    fireEvent.click(screen.getByRole('button', { name: 'Build unified dossier' }));
    await waitFor(() => expect(screen.getByTestId('unified-dossier-server-verdict').textContent).toBe('PARTIAL_UNVERIFIED'));
    // The analysis's own normalized deadline and the receipt's seed win over the lab's text inputs.
    expect(getAuthoritativeReleaseStatus).toHaveBeenCalledWith({
      projectKey: 'TGEXEC', seed: 314159, deadline: '2027-02-15T23:59:59.000Z', confluencePageId: '2523162', allowedSpaceIds: ['2523144'],
    });
    expect(screen.getByTestId('unified-dossier-verdict').textContent).toMatch(/Partial/);
  });

  it('does not ask the server for a synthetic scenario or a multi-project analysis, and says why', async () => {
    const getAuthoritativeReleaseStatus = vi.fn();
    const api: DossierApi = {
      readConfluenceReleaseEvidence: vi.fn(),
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: null })),
      verifyMultiRoleAuditLedger: vi.fn(async () => ({ ok: true as const, data: { valid: true, complete: true, sequence: 0, headHash: '0'.repeat(64) } })),
      getAuthoritativeReleaseStatus: getAuthoritativeReleaseStatus as any,
    };
    render(
      <ImmuneEvidenceProvider>
        <UnifiedReleaseDossier scope="m" isScenario={false} analysis={ANALYSIS} receipt={RECEIPT} receiptVerified immuneState="healthy" recheckState={null}
          projectKeys={['TGEXEC', 'OPS']} api={api} />
      </ImmuneEvidenceProvider>,
    );
    fireEvent.click(screen.getByTestId('unified-release-dossier').querySelector('summary')!);
    fireEvent.click(screen.getByRole('button', { name: 'Build unified dossier' }));
    await waitFor(() => expect(screen.getByTestId('unified-dossier-server-verdict').textContent).toBe('not available'));
    expect(screen.getByTestId('unified-dossier-result').textContent).toMatch(/covers one project; this analysis spans 2/);
    expect(getAuthoritativeReleaseStatus).not.toHaveBeenCalled();
  });

  it('shows accurate guidance instead of stale approval copy when auto-discovery has no Jira forecast', async () => {
    const api: DossierApi = {
      readConfluenceReleaseEvidence: vi.fn(),
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: null })),
      verifyMultiRoleAuditLedger: vi.fn(async () => ({ ok: true as const, data: { valid: true, complete: true, sequence: 0, headHash: '0'.repeat(64) } })),
      discoverConfluenceRemoteLinks: vi.fn(),
    };
    render(
      <ImmuneEvidenceProvider>
        <UnifiedReleaseDossier scope="no-forecast" expectedTenant={TENANT} isScenario={false} analysis={null} receipt={null} receiptVerified={false} immuneState="revalidation-required" recheckState={null} api={api} />
      </ImmuneEvidenceProvider>,
    );
    fireEvent.click(screen.getByTestId('unified-release-dossier').querySelector('summary')!);
    fireEvent.click(screen.getByRole('button', { name: 'Build unified dossier' }));
    await waitFor(() => expect(screen.getByTestId('unified-dossier-discovery-note').textContent).toMatch(/Run a Jira forecast first/i));
    expect(screen.getByTestId('unified-dossier-discovery-note').textContent).not.toMatch(/requires approval to add/i);
    expect(api.discoverConfluenceRemoteLinks).not.toHaveBeenCalled();
  });

  it('reports non-admin TENANT_ADMIN_REQUIRED honestly as unverified partial rather than a governance failure', async () => {
    const api: DossierApi = {
      readConfluenceReleaseEvidence: vi.fn(),
      getMultiRolePolicy: vi.fn(async () => ({ ok: true as const, data: null })),
      verifyMultiRoleAuditLedger: vi.fn(async () => ({ ok: false as const, error: { code: 'TENANT_ADMIN_REQUIRED', message: 'Global admin required.', retryable: false } })),
    };
    render(
      <ImmuneEvidenceProvider>
        <UnifiedReleaseDossier scope="na" expectedTenant={TENANT} isScenario={false} analysis={ANALYSIS} receipt={RECEIPT} receiptVerified immuneState="healthy" recheckState={null} api={api} />
      </ImmuneEvidenceProvider>,
    );
    fireEvent.click(screen.getByTestId('unified-release-dossier').querySelector('summary')!);
    fireEvent.click(screen.getByRole('button', { name: 'Build unified dossier' }));
    await waitFor(() => expect(screen.getByTestId('unified-dossier-verdict').textContent).toMatch(/Partial/));
    expect(screen.getByTestId('unified-dossier-result').textContent).toMatch(/global Jira administrator permission/i);
    expect(screen.getByTestId('unified-dossier-result').textContent).not.toMatch(/Blocker:.*Global admin required/);
  });
});

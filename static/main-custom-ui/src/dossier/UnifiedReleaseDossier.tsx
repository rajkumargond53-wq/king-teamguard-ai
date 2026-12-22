import { useId, useState } from 'react';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import type { ImmuneState } from '../immune/coordinator';
import { useImmuneEvidence } from '../immune/EvidenceSignals';
import type { jiraApi } from '../lib/api';
import type { DecisionAnalysisResponseV1, HistoryAnalysis } from '../types';
import { readServerDiscovery } from './confluence-discovery';
import {
  buildUnifiedReleaseDossier,
  NEXT_ROADMAP_PHASES,
  type DossierConfluenceInput,
  type DossierGovernanceInput,
  type DossierServerStatusInput,
  type DossierVerdict,
  type UnifiedReleaseDossierResult,
} from './release-dossier';

const DIGITS = /^\d{1,20}$/;

const VERDICT_LABEL: Readonly<Record<DossierVerdict, string>> = {
  VERIFIED_RELEASE_DOSSIER: 'Verified release dossier',
  SYNTHETIC_DEMO_ONLY: 'Synthetic demo only (not live)',
  PARTIAL_UNVERIFIED: 'Partial — unverified',
  BLOCKED_CONFLICT_OR_STALE: 'Blocked — conflict or stale evidence',
};

export interface DossierApi {
  readConfluenceReleaseEvidence: typeof jiraApi.readConfluenceReleaseEvidence;
  getMultiRolePolicy: typeof jiraApi.getMultiRolePolicy;
  verifyMultiRoleAuditLedger: typeof jiraApi.verifyMultiRoleAuditLedger;
  discoverConfluenceRemoteLinks?: typeof jiraApi.discoverConfluenceRemoteLinks;
  getAuthoritativeReleaseStatus?: typeof jiraApi.getAuthoritativeReleaseStatus;
}

const HEX64 = /^[a-f0-9]{64}$/;

/** Read only the fields the dossier binds from the server's release-status answer. */
function serverStatusOf(projectKey: string, res: Awaited<ReturnType<typeof jiraApi.getAuthoritativeReleaseStatus>>): DossierServerStatusInput {
  if (!res.ok) return { ok: false, projectKey, errorCode: res.error?.code ?? 'UNAVAILABLE' };
  const d = (res as { data?: Record<string, unknown> }).data ?? (res as unknown as Record<string, unknown>);
  const jira = (d.jira ?? null) as { digest?: unknown; semanticDigest?: unknown } | null;
  const verdict = typeof d.verdict === 'string' ? d.verdict : null;
  const statusDigest = typeof d.statusDigest === 'string' && HEX64.test(d.statusDigest) ? d.statusDigest : null;
  if (d.ok === false || !verdict || !statusDigest) {
    const err = d.error as { code?: unknown } | undefined;
    return { ok: false, projectKey, errorCode: typeof err?.code === 'string' ? err.code : 'UNVERIFIED' };
  }
  return {
    ok: true,
    projectKey,
    verdict,
    statusDigest,
    jiraDigest: typeof jira?.digest === 'string' ? jira.digest : null,
    jiraSemanticDigest: typeof jira?.semanticDigest === 'string' && HEX64.test(jira.semanticDigest) ? jira.semanticDigest : null,
    blockers: Array.isArray(d.blockers) ? d.blockers.filter((b): b is string => typeof b === 'string').slice(0, 5) : [],
  };
}

/**
 * One-click Unified Release Dossier panel (Phase A).
 * Connects existing Jira forecasting/receipts, Confluence read-only evidence, server-side
 * multi-role governance + audit chain, Decision Immune, Continuous Assurance, and Decision Passport.
 *
 * - Read-only: zero Jira, Confluence, or governance storage writes.
 * - Publishes stale/invalid evidence back to `useImmuneEvidence` so Immune withdraws automatically.
 * - Plain text only (no `role="status"` collision with DecisionImmune).
 * - Never promotes UI advisory state or synthetic scenarios to server authorization.
 */
export function UnifiedReleaseDossier({
  scope,
  expectedTenant = null,
  isScenario,
  analysis,
  receipt,
  receiptVerified,
  immuneState,
  recheckState,
  recoveryEvaluated = false,
  recoveryPlanCount = 0,
  passportRoot = null,
  history = null,
  seed = null,
  deadline = null,
  projectKeys = null,
  api,
}: {
  scope: string;
  expectedTenant?: string | null;
  isScenario: boolean;
  analysis: DecisionAnalysisResponseV1 | null;
  receipt: MathReceiptV1 | null;
  receiptVerified: boolean;
  immuneState: ImmuneState;
  recheckState: string | null;
  recoveryEvaluated?: boolean;
  recoveryPlanCount?: number;
  passportRoot?: string | null;
  history?: HistoryAnalysis | null;
  /** The lab's seed and deadline (date), used only when the analysis or receipt does not carry them. */
  seed?: number | null;
  deadline?: string | null;
  projectKeys?: readonly string[] | null;
  api?: DossierApi;
}) {
  const signalId = useId();
  const immuneSignals = useImmuneEvidence();
  const [open, setOpen] = useState(false);
  const [pageId, setPageId] = useState('');
  const [spaceIds, setSpaceIds] = useState('');
  const [busy, setBusy] = useState(false);
  const [dossier, setDossier] = useState<UnifiedReleaseDossierResult | null>(null);
  const [discoveryNote, setDiscoveryNote] = useState('');

  const buildDossier = async () => {
    setBusy(true);
    setDiscoveryNote('');
    try {
      const client: DossierApi = api ?? (await import('../lib/api')).jiraApi;
      // 1. Bounded server-side Confluence discovery from authorized Jira remote links when no manual pageId is entered.
      let trimmedPage = pageId.trim();
      const parsedSpaces = [...new Set(spaceIds.split(/[\s,]+/).filter(Boolean))].filter((id) => DIGITS.test(id));
      let confluence: DossierConfluenceInput | null = null;
      if (!trimmedPage && !isScenario && analysis?.evidence?.issues?.length && client.discoverConfluenceRemoteLinks) {
        const issueKeys = analysis.evidence.issues.map((i) => i.key).slice(0, 10);
        const projectKeys = [...new Set(issueKeys.map((k) => k.slice(0, k.lastIndexOf('-'))).filter(Boolean))].slice(0, 5);
        const disc = readServerDiscovery(await client.discoverConfluenceRemoteLinks({ projectKeys, issueKeys }));
        if (disc.ok && disc.candidates.length) {
          const first = disc.candidates[0];
          trimmedPage = first.pageId;
          setDiscoveryNote(`Discovered ${disc.candidates.length} linked Confluence page(s) from Jira remote links (first: ${first.pageId} from ${first.sourceIssueKey}).${parsedSpaces.length ? '' : ' Enter numeric allowed space IDs to verify page digest.'}`);
        } else {
          setDiscoveryNote(disc.ok ? 'No same-host Confluence page links found on the selected Jira issues.' : `Remote-link discovery refused: ${disc.code}.`);
        }
      } else if (!trimmedPage) {
        if (!isScenario && !analysis?.evidence?.issues?.length) {
          setDiscoveryNote('Run a Jira forecast first to auto-discover linked Confluence pages, or enter a Confluence page ID and numeric space IDs.');
        } else {
          setDiscoveryNote('Enter a Confluence page ID and numeric space IDs to include Confluence evidence.');
        }
      }
      if (trimmedPage && DIGITS.test(trimmedPage) && parsedSpaces.length > 0) {
        const res = await client.readConfluenceReleaseEvidence({ pageId: trimmedPage, allowedSpaceIds: parsedSpaces });
        if (res.ok && res.data && res.data.isLiveAtlassian === true) {
          const d = res.data;
          confluence = {
            ok: true,
            isLiveAtlassian: true,
            tenantId: typeof d.tenantId === 'string' ? d.tenantId : null,
            pageId: typeof d.pageId === 'string' ? d.pageId : trimmedPage,
            spaceId: typeof d.spaceId === 'string' ? d.spaceId : null,
            pageVersion: typeof d.pageVersion === 'number' ? d.pageVersion : null,
            updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : null,
            contentSha256: typeof d.contentSha256 === 'string' ? d.contentSha256 : null,
            fetchedAt: typeof d.fetchedAt === 'string' ? d.fetchedAt : null,
          };
        } else {
          confluence = {
            ok: false,
            errorCode: !res.ok ? res.error.code : 'CONFLUENCE_UNVERIFIED',
            errorMessage: !res.ok ? res.error.message : 'Confluence evidence could not be verified.',
          };
        }
      } else if (trimmedPage) {
        confluence = {
          ok: false,
          errorCode: 'INVALID_CONFLUENCE_INPUT',
          errorMessage: 'Provide a numeric page ID and at least one numeric space ID.',
        };
      }

      // 2. Server-side multi-role policy & audit-chain verification (strictly read-only).
      let governance: DossierGovernanceInput;
      try {
        const [polRes, auditRes] = await Promise.all([client.getMultiRolePolicy(), client.verifyMultiRoleAuditLedger()]);
        const polData = polRes.ok && polRes.data ? polRes.data : null;
        const auditRequiresAdmin = !auditRes.ok && auditRes.error.code === 'TENANT_ADMIN_REQUIRED';
        const auditData = auditRes.ok && auditRes.data ? auditRes.data : null;
        governance = {
          policyConfigured: Boolean(polData),
          policyDigest: typeof polData?.policyDigest === 'string' ? polData.policyDigest : null,
          policyRevision: typeof polData?.revision === 'number' ? polData.revision : null,
          tenantId: typeof polData?.tenantId === 'string' ? polData.tenantId : null,
          auditVerified: Boolean(auditData?.valid === true && auditData?.complete === true),
          auditStatus: auditRequiresAdmin ? 'requires-admin' : auditData?.valid === true && auditData?.complete === true ? 'verified' : 'failed',
          auditSequence: typeof auditData?.sequence === 'number' ? auditData.sequence : 0,
          auditHeadHash: typeof auditData?.headHash === 'string' ? auditData.headHash : null,
          serverAuthorizationVerified: false,
          errorMessage: !polRes.ok ? polRes.error.message : !auditRes.ok && !auditRequiresAdmin ? auditRes.error.message : null,
        };
      } catch {
        governance = {
          policyConfigured: false,
          auditVerified: false,
          serverAuthorizationVerified: false,
          errorMessage: 'Governance read failed (fail-closed).',
        };
      }

      // 3. The server's own verdict for the same project (shared with Rovo & MCP). Never skipped silently.
      let serverStatus: DossierServerStatusInput | null = null;
      if (!isScenario && analysis) {
        const keys = projectKeys?.length
          ? [...new Set(projectKeys)]
          : [...new Set((analysis.evidence?.issues ?? []).map((i) => i.key.slice(0, i.key.lastIndexOf('-'))).filter(Boolean))];
        if (keys.length !== 1) {
          serverStatus = { ok: false, skippedReason: `The server release status covers one project; this analysis spans ${keys.length}.` };
        } else if (!client.getAuthoritativeReleaseStatus) {
          serverStatus = { ok: false, skippedReason: 'Server release-status check is not available on this page.' };
        } else {
          try {
            // Same inputs this page's analysis used: its normalized deadline and the receipt's seed.
            const usedSeed = receipt?.normalizedInput?.seed ?? seed;
            const usedDeadline = analysis.evidence?.deadline ?? (deadline ? `${deadline}T23:59:59.000Z` : null);
            const res = await client.getAuthoritativeReleaseStatus({
              projectKey: keys[0],
              ...(Number.isSafeInteger(usedSeed) ? { seed: usedSeed as number } : {}),
              deadline: usedDeadline,
              ...(trimmedPage && DIGITS.test(trimmedPage) && parsedSpaces.length > 0 ? { confluencePageId: trimmedPage, allowedSpaceIds: parsedSpaces } : {}),
            });
            serverStatus = serverStatusOf(keys[0], res);
          } catch {
            serverStatus = { ok: false, projectKey: keys[0], errorCode: 'SERVER_STATUS_FAILED' };
          }
        }
      }

      // 4. Compose canonical SHA-256 Unified Release Dossier.
      const built = buildUnifiedReleaseDossier({
        expectedTenant,
        nowIso: new Date().toISOString(),
        isScenario,
        analysis,
        receipt,
        receiptVerified,
        immuneState,
        recheckState,
        confluence,
        recovery: recoveryEvaluated ? { evaluated: true, planCount: recoveryPlanCount } : null,
        governance,
        passport: passportRoot ? { rootDigest: passportRoot } : null,
        history,
        serverStatus,
      });
      setDossier(built);

      // 5. Feed invalid/blocked dossier evidence directly back into Decision Immune signals.
      if (built.verdict === 'BLOCKED_CONFLICT_OR_STALE' && built.blockers.length > 0) {
        immuneSignals.publish(scope, 'release', { status: 'invalid', reason: `Unified dossier blocked: ${built.blockers[0]}` }, signalId);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="help" data-testid="unified-release-dossier" open={open}>
      <summary onClick={(event) => { event.preventDefault(); setOpen((prev) => !prev); }}>
        Unified release dossier (Phase A · read-only){dossier ? ` · ${VERDICT_LABEL[dossier.verdict]}` : ''}
      </summary>
      {open && (
        <>
          <p className="muted">
            Binds live Jira forecasting &amp; Math Receipt, optional Confluence page digest, server multi-role policy &amp; audit chain, Decision Immune, Continuous Assurance, and Decision Passport into one canonical SHA-256 dossier. Strictly read-only; never promotes advisory UI checks to server authorization.
          </p>
          <div className="receipt-actions" style={{ alignItems: 'center', marginTop: '0.5rem', marginBottom: '0.5rem' }}>
            <label>Confluence page ID (optional) <input inputMode="numeric" value={pageId} maxLength={20} onChange={(e) => setPageId(e.target.value)} placeholder="123456" /></label>
            <label>Space IDs (numeric) <input inputMode="numeric" value={spaceIds} onChange={(e) => setSpaceIds(e.target.value)} placeholder="98765" /></label>
            <button type="button" className="button button-small" disabled={busy} onClick={() => void buildDossier()}>
              {busy ? 'Building dossier…' : 'Build unified dossier'}
            </button>
          </div>
          {discoveryNote && <p className="muted" data-testid="unified-dossier-discovery-note"><small>{discoveryNote}</small></p>}
          {dossier && (
            <div data-testid="unified-dossier-result">
              <p>
                <strong data-testid="unified-dossier-verdict">{VERDICT_LABEL[dossier.verdict]}</strong> · digest <code>{dossier.dossierDigest.slice(0, 16)}…</code> · Server verdict: <strong data-testid="unified-dossier-server-verdict">{dossier.serverVerdict ?? 'not available'}</strong> · Execution authorized: <strong>No</strong>
              </p>
              <ul className="plain-list">
                {dossier.sources.map((src) => (
                  <li key={src.id}>
                    <b>[{src.status.toUpperCase()}] {src.label}:</b> {src.detail}
                    {src.digest ? <> <code>{src.digest.slice(0, 12)}…</code></> : null}
                  </li>
                ))}
              </ul>
              {dossier.blockers.length > 0 && (
                <ul className="plain-list">
                  {dossier.blockers.map((b) => <li key={b}><b>Blocker:</b> {b}</li>)}
                </ul>
              )}
              {dossier.missing.length > 0 && (
                <ul className="plain-list">
                  {dossier.missing.map((m) => <li key={m} className="muted">Pending: {m}</li>)}
                </ul>
              )}
            </div>
          )}
          <p className="muted"><small><strong>Next phases:</strong> {NEXT_ROADMAP_PHASES.join(' ')}</small></p>
        </>
      )}
    </details>
  );
}

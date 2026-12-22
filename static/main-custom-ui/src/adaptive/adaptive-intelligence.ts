/**
 * Adaptive Intelligence Interface — deterministic, rule-based presentation adaptation.
 *
 * Adapts existing workspaces strictly from ACTUAL decision, risk, evidence, and governance states.
 *
 * NON-NEGOTIABLE GUARANTEES:
 *   - Deterministic rule-based adaptation only (`usesGenerativeAi: false`, `mode: 'DETERMINISTIC_RULES'`).
 *   - Never fabricates intelligence, probabilities, forecasts, or hidden backend progress.
 *   - Role lens controls presentation & progressive disclosure ONLY (`presentationOnlyRoleLens: true`).
 *   - NEVER infers or grants authorization from UI roles (`authorizationGranted: false`).
 *   - Reuses existing workspaces (`decision-lab`, `decision-trust`) and theme tokens.
 */
import type { ImmuneState } from '../immune/coordinator';
import type { WorkspaceId } from '../lib/workspaces';

export const ADAPTIVE_INTELLIGENCE_VERSION = 'king-adaptive-intelligence.1.0.0' as const;

export type AdaptiveRole = 'executive' | 'release_manager' | 'engineer' | 'auditor';
export type RiskSeverity = 'critical' | 'high' | 'medium' | 'low';

export const ADAPTIVE_ROLE_LABELS: Readonly<Record<AdaptiveRole, string>> = Object.freeze({
  executive: 'Executive',
  release_manager: 'Release Manager',
  engineer: 'Engineer',
  auditor: 'Auditor',
});

export interface AdaptiveEvidenceItem {
  kind: string;
  status: string;
  reason?: string;
}

export interface AdaptiveInput {
  role: AdaptiveRole;
  immuneState: ImmuneState;
  immuneReason: string;
  recommendation: string | null;
  isSynthetic: boolean;
  recheckState: string | null;
  evidenceStatuses: readonly AdaptiveEvidenceItem[];
  hasError: boolean;
  errorText?: string | null;
  busy: boolean;
  governanceState?: string | null;
}

export interface AdaptiveRiskItem {
  id: string;
  severity: RiskSeverity;
  source: 'decision-immune' | 'evidence-signal' | 'assurance-recheck' | 'governance' | 'provenance' | 'runtime';
  title: string;
  detail: string;
}

export interface AdaptiveAction {
  id: string;
  label: string;
  reason: string;
  workspace: WorkspaceId;
  view?: string;
}

export interface AdaptiveView {
  algorithmVersion: typeof ADAPTIVE_INTELLIGENCE_VERSION;
  /** ALWAYS 'DETERMINISTIC_RULES'. */
  mode: 'DETERMINISTIC_RULES';
  /** ALWAYS false: this module performs no generative AI inference. */
  usesGenerativeAi: false;
  /** ALWAYS true: role selection is purely a display lens. */
  presentationOnlyRoleLens: true;
  /** ALWAYS false: UI roles never grant authorization. */
  authorizationGranted: false;
  role: AdaptiveRole;
  headline: string;
  summary: string;
  prioritizedRisks: AdaptiveRiskItem[];
  contextualActions: AdaptiveAction[];
  autoExpandRisks: boolean;
  autoExpandActions: boolean;
  provenanceNote: string;
}

const SEVERITY_ORDER: Readonly<Record<RiskSeverity, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const ROLE_HEADLINES: Readonly<Record<AdaptiveRole, Readonly<Record<string, string>>>> = {
  executive: {
    healthy: 'Decision currently meets checked policy limits',
    'risk-detected': 'Schedule or recurrence risk requires executive attention',
    'recovery-recommended': 'Recovery option available for human review',
    'no-safe-recommendation': 'No safe recovery option meets policy limits',
    'human-approval-required': 'Decision requires formal human approval',
    'evidence-invalidated': 'Decision withdrawn — evidence invalidated',
    'revalidation-required': 'Decision paused — revalidation required',
    'insufficient-evidence': 'Decision abstained — insufficient evidence',
    'error-or-timeout': 'Check did not complete — no decision current',
    'analysis-required': 'Run an assessment before making a decision',
  },
  release_manager: {
    healthy: 'Current receipt verified — review release evidence before shipping',
    'risk-detected': 'Release risk detected — review mitigation and CI evidence',
    'recovery-recommended': 'Review modeled recovery options before release gate',
    'no-safe-recommendation': 'Release gate risk: no modeled recovery satisfies limits',
    'human-approval-required': 'Human sign-off required before any release action',
    'evidence-invalidated': 'Hold release — bound evidence was invalidated',
    'revalidation-required': 'Hold release — recheck after context or network change',
    'insufficient-evidence': 'Hold release — required evidence is incomplete',
    'error-or-timeout': 'Hold release — verification timed out or failed',
    'analysis-required': 'No current release assessment yet',
  },
  engineer: {
    healthy: 'Forecast receipt current; verify dependencies and test evidence as needed',
    'risk-detected': 'Inspect critical path, blockers and recurrence signals',
    'recovery-recommended': 'Inspect modeled intervention trade-offs in Decision Lab',
    'no-safe-recommendation': 'Inspect unsatisfied constraints in Decision Lab',
    'human-approval-required': 'Review exact inputs, seed, deadline and Passport lineage',
    'evidence-invalidated': 'Evidence mismatch or tamper detected — inspect Passport and receipt',
    'revalidation-required': 'Context changed — rerun bounded check for fresh receipt',
    'insufficient-evidence': 'Missing deadline, estimates or linked evidence — check inputs',
    'error-or-timeout': 'Request failed or timed out — check error details and retry manually',
    'analysis-required': 'Select project, seed and deadline, then refresh',
  },
  auditor: {
    healthy: 'Checked state current; verify cryptographic lineage and server controls separately',
    'risk-detected': 'Active risk flagged; preserve current evidence for review',
    'recovery-recommended': 'Modeled recovery awaits independent human governance review',
    'no-safe-recommendation': 'Abstention recorded — policy limits were not met',
    'human-approval-required': 'Human approval gate active — client views grant no authority',
    'evidence-invalidated': 'Invalidation event recorded — prior recommendation withdrawn',
    'revalidation-required': 'Stale state recorded — fresh read required to re-establish currency',
    'insufficient-evidence': 'Abstention recorded due to incomplete input evidence',
    'error-or-timeout': 'Fail-closed withdrawal recorded after error or timeout',
    'analysis-required': 'No current assessment artifact bound to this context',
  },
};

/**
 * Pure, deterministic adaptation from actual app state to a role-aware presentation view.
 * Produces zero fabricated metrics and never grants authorization.
 */
export function buildAdaptiveView(input: AdaptiveInput): AdaptiveView {
  const risks: AdaptiveRiskItem[] = [];

  if (input.hasError || input.immuneState === 'error-or-timeout') {
    risks.push({
      id: 'runtime-error',
      severity: 'critical',
      source: 'runtime',
      title: 'Check failed or timed out (fail-closed)',
      detail: input.errorText?.trim() || input.immuneReason || 'No recommendation is retained after a failed check.',
    });
  }

  if (input.immuneState === 'evidence-invalidated') {
    risks.push({
      id: 'evidence-invalidated',
      severity: 'critical',
      source: 'decision-immune',
      title: 'Evidence invalidated — recommendation withdrawn',
      detail: input.immuneReason,
    });
  }

  if (input.immuneState === 'no-safe-recommendation') {
    risks.push({
      id: 'no-safe-recovery',
      severity: 'high',
      source: 'decision-immune',
      title: 'No safe recommendation within policy limits',
      detail: input.immuneReason,
    });
  } else if (input.immuneState === 'risk-detected') {
    risks.push({
      id: 'risk-detected',
      severity: 'high',
      source: 'decision-immune',
      title: 'Active decision or recurrence risk detected',
      detail: input.immuneReason,
    });
  } else if (input.immuneState === 'human-approval-required') {
    risks.push({
      id: 'human-approval-required',
      severity: 'high',
      source: 'governance',
      title: 'Human approval required before acting',
      detail: input.immuneReason,
    });
  }

  if (input.immuneState === 'revalidation-required') {
    risks.push({
      id: 'revalidation-required',
      severity: 'medium',
      source: 'decision-immune',
      title: 'Evidence may be stale — revalidation required',
      detail: input.immuneReason,
    });
  } else if (input.immuneState === 'insufficient-evidence') {
    risks.push({
      id: 'insufficient-evidence',
      severity: 'medium',
      source: 'decision-immune',
      title: 'Insufficient evidence to conclude',
      detail: input.immuneReason,
    });
  } else if (input.immuneState === 'analysis-required') {
    risks.push({
      id: 'analysis-required',
      severity: 'low',
      source: 'decision-immune',
      title: 'Initial assessment not yet run',
      detail: 'Run a bounded read-only check before relying on any forecast.',
    });
  }

  if (input.recheckState === 'withdrawn' || input.recheckState === 'exhausted' || input.recheckState === 'error') {
    risks.push({
      id: `recheck-${input.recheckState}`,
      severity: input.recheckState === 'withdrawn' ? 'critical' : 'high',
      source: 'assurance-recheck',
      title: `Receipt recheck state: ${input.recheckState}`,
      detail: 'Continuous Assurance withdrew or paused verification; refresh explicitly to re-establish currency.',
    });
  }

  for (const sig of input.evidenceStatuses) {
    if (sig.status === 'invalid') {
      risks.push({
        id: `sig-${sig.kind}-invalid`,
        severity: 'critical',
        source: 'evidence-signal',
        title: `${sig.kind} evidence signal invalid`,
        detail: sig.reason || 'Review the corresponding evidence panel.',
      });
    } else if (sig.status === 'risk') {
      risks.push({
        id: `sig-${sig.kind}-risk`,
        severity: 'high',
        source: 'evidence-signal',
        title: `${sig.kind} signal flags risk`,
        detail: sig.reason || 'Review the corresponding evidence panel.',
      });
    } else if (sig.status === 'stale' || sig.status === 'unknown') {
      risks.push({
        id: `sig-${sig.kind}-${sig.status}`,
        severity: 'medium',
        source: 'evidence-signal',
        title: `${sig.kind} evidence signal is ${sig.status}`,
        detail: sig.reason || 'Repeat the existing check to refresh this signal.',
      });
    }
  }

  if (input.governanceState && /BLOCKED|EXPIRED|WITHDRAWN|STALE/i.test(input.governanceState)) {
    risks.push({
      id: 'governance-blocked',
      severity: 'high',
      source: 'governance',
      title: `Governance state: ${input.governanceState}`,
      detail: 'Client-side governance status is advisory only; server workflow enforces writes.',
    });
  }

  if (input.isSynthetic) {
    risks.push({
      id: 'synthetic-provenance',
      severity: 'low',
      source: 'provenance',
      title: 'Synthetic scenario active (not live Jira data)',
      detail: 'Use this for demonstration and rehearsal only; never treat synthetic results as live production evidence.',
    });
  }

  const prioritizedRisks = [...risks].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.id.localeCompare(b.id),
  );

  // Contextual workspace actions mapped strictly to existing workspaces (zero fake Execute/Approve buttons).
  const contextualActions: AdaptiveAction[] = [];
  if (['risk-detected', 'recovery-recommended', 'no-safe-recommendation', 'insufficient-evidence', 'analysis-required'].includes(input.immuneState)) {
    contextualActions.push({
      id: 'open-recovery',
      label: 'Open Decision Lab',
      reason: 'Inspect forecasts, assumptions, constraints and modeled recovery trade-offs.',
      workspace: 'decision-lab',
      view: 'intelligence',
    });
  }
  if (['evidence-invalidated', 'revalidation-required', 'human-approval-required', 'healthy'].includes(input.immuneState) || input.role === 'auditor' || input.role === 'release_manager') {
    contextualActions.push({
      id: 'open-trust',
      label: 'Inspect Trust & Evidence',
      reason: 'Verify Decision Passport, Release Evidence, Digital Twin and cryptographic lineage.',
      workspace: 'decision-trust',
    });
  }
  if (input.role === 'executive' && !contextualActions.some((a) => a.id === 'open-recovery')) {
    contextualActions.push({
      id: 'open-recovery',
      label: 'Review Recovery Options',
      reason: 'Compare modeled schedule outcomes and policy compliance.',
      workspace: 'decision-lab',
      view: 'intelligence',
    });
  }

  const hasSevere = prioritizedRisks.some((r) => r.severity === 'critical' || r.severity === 'high');
  const headline = ROLE_HEADLINES[input.role][input.immuneState] ?? 'Review current decision state';
  const summary = input.busy
    ? 'A bounded read-only check is currently in progress. Wait for completion or cancel locally.'
    : input.recommendation
      ? `${input.immuneReason} Suggested human review: ${input.recommendation}`
      : input.immuneReason;

  return {
    algorithmVersion: ADAPTIVE_INTELLIGENCE_VERSION,
    mode: 'DETERMINISTIC_RULES',
    usesGenerativeAi: false,
    presentationOnlyRoleLens: true,
    authorizationGranted: false,
    role: input.role,
    headline,
    summary,
    prioritizedRisks,
    contextualActions,
    autoExpandRisks: hasSevere || input.role === 'engineer' || input.role === 'auditor',
    autoExpandActions: hasSevere || input.role === 'release_manager',
    provenanceNote: `Deterministic rule-based adaptation (not generative AI inference). Role lens ("${ADAPTIVE_ROLE_LABELS[input.role]}") adjusts presentation only and grants no authorization. Source: ${input.isSynthetic ? 'synthetic scenario (not live Jira)' : 'live Jira read-only state'}.`,
  };
}

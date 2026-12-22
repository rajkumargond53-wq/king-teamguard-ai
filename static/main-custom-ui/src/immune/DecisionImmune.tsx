import type { DecisionAnalysisResponseV1, HistoryAnalysis } from '../types';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { buildExecutiveDecision, type ExecutiveDecision } from '../lib/executiveDecision';
import type { VerdictPolicy } from '../../../../src/quant/verdict';
import { calibrationReport } from '../../../../src/quant/calibration';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';
import type { DecisionLabController } from '../components/useDecisionLab';
import type { RecoveryController } from '../components/useRecovery';
import type { WorkspaceId } from '../lib/workspaces';
import { assessment, classify, coordinate, receiptOf, type Assessment } from './coordinator';
import { immuneScopeKey, useImmuneEvidence } from './EvidenceSignals';
import { AdaptiveIntelligencePanel } from '../adaptive/AdaptiveIntelligencePanel';
import { UnifiedReleaseDossier } from '../dossier/UnifiedReleaseDossier';
import { ContinuousAssuranceStatus } from '../assurance/ContinuousAssuranceStatus';
import { useAssuranceRecheck } from '../assurance/useAssuranceRecheck';
const TIMEOUT = 60_000;

export function DecisionImmune({ lab, recovery, policy, decision, history = null, onNavigate }: { lab: DecisionLabController; recovery: RecoveryController; policy: VerdictPolicy; decision: ExecutiveDecision | null; history?: HistoryAnalysis | null; onNavigate: (workspace: WorkspaceId, view?: string) => void }) {
  const signals = useImmuneEvidence();
  const snapshot = lab.visibleAnalysis;
  const { key, scope } = immuneScopeKey(lab.selectionKey, lab.seed, lab.deadline, lab.assumptionInputs, recovery.inputs, policy, snapshot?.inputHash ?? null);
  const currentKey = useRef(key); currentKey.current = key;
  const invalidateDecisionRef = useRef(lab.invalidateDecisionResult); invalidateDecisionRef.current = lab.invalidateDecisionResult;
  const invalidateAnalysisRef = useRef(lab.invalidateAnalysis); invalidateAnalysisRef.current = lab.invalidateAnalysis;
  const policyRef = useRef(policy); policyRef.current = policy;
  const historyRef = useRef(history); historyRef.current = history;
  const sequence = useRef(0); const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ key: string; value: Assessment; inputHash: string | null; source?: DecisionAnalysisResponseV1 } | null>(null);
  const [clock, setClock] = useState(0);
  useEffect(() => { signals.bind(scope); }, [scope, signals.bind]);
  // On-demand recheck of the receipt behind this assessment. It reuses the same two read-only calls as `run` and
  // retracts the assessment at once on any withdrawal. No timer, no polling, no job.
  const recheck = useAssuranceRecheck({
    scope: key, receipt: receiptOf(outcome?.source ?? null), maxAgeHours: policy.maxEvidenceAgeHours,
    services: {
      verify: async receipt => (await lab.runReceiptVerification('current', JSON.stringify(receipt)))?.phase3b?.verification ?? null,
      fresh: receipt => lab.analyze(lab.projectKeys, receipt.normalizedInput.seed, receipt.normalizedInput.deadline, lab.assumptionInputs, { mode: 'receipt' }).then(response => response.ok ? response.data : null),
    },
    onWithdraw: withdrawn => {
      sequence.current++; running.current = false; setBusy(false);
      if (timer.current) clearTimeout(timer.current);
      invalidateAnalysisRef.current();
      setOutcome({ key: currentKey.current, value: assessment(withdrawn.state === 'withdrawn' ? 'evidence-invalidated' : 'revalidation-required', `Receipt recheck: ${withdrawn.reasons.join(' ') || 'the recommendation is withdrawn.'}`), inputHash: null });
    },
  });
  useEffect(() => {
    sequence.current++; running.current = false; setBusy(false); setOutcome(null);
    if (timer.current) clearTimeout(timer.current);
    return () => { sequence.current++; running.current = false; if (timer.current) clearTimeout(timer.current); };
  }, [key]);
  const cancel = () => {
    sequence.current++; running.current = false; setBusy(false);
    if (timer.current) clearTimeout(timer.current);
    invalidateAnalysisRef.current();
    setOutcome({ key, value: assessment('revalidation-required', 'Local waiting cancelled. Already issued read-only requests may finish; their results are ignored.'), inputHash: null });
  };
  const run = async () => {
    if (running.current || lab.loading || !lab.live || !lab.projectKeys.length || lab.invalidAssumptionKeys.length) return;
    const started = performance.now();
    const mine = ++sequence.current; const requestKey = key;
    running.current = true; setBusy(true); setOutcome(null);
    const valid = () => sequence.current === mine && currentKey.current === requestKey;
    let verifying = false;
    const publish = (value: Assessment) => {
      if (value.state === 'revalidation-required') verifying = true;
      if (['healthy', 'human-approval-required', 'recovery-recommended'].includes(value.state)) return;
      if (!valid()) return;
      if (verifying && ['evidence-invalidated', 'insufficient-evidence', 'error-or-timeout'].includes(value.state)) invalidateAnalysisRef.current();
      setOutcome({ key: requestKey, value, inputHash: null });
    };
    timer.current = setTimeout(() => {
      if (!valid()) return;
      sequence.current++; running.current = false; setBusy(false); invalidateAnalysisRef.current();
      setOutcome({ key: requestKey, value: assessment('error-or-timeout', 'The 60-second coordination budget ended. No recommendation remains current.'), inputHash: null });
    }, TIMEOUT);
    const analyzeReceipt = (receipt: MathReceiptV1) => lab.analyze(lab.projectKeys, receipt.normalizedInput.seed, receipt.normalizedInput.deadline, lab.assumptionInputs, { mode: 'receipt' });
    let leased = false;
    try {
      const result = await coordinate({
        forecast: async () => await lab.run({ mode: 'receipt' }) ?? null,
        recover: async () => await recovery.find() ?? null,
        recoveryProblem: () => recovery.validateProblem?.() ?? null,
        verify: async receipt => { const response = await lab.runReceiptVerification('current', JSON.stringify(receipt)); return response?.phase3b?.verification ?? null; },
        fresh: async receipt => { const response = await analyzeReceipt(receipt); return response.ok ? response.data : null; },
        decide: (data, verified = false) => verified
          ? buildExecutiveDecision(data, { status: 'verified' }, policyRef.current, historyRef.current)
          : buildExecutiveDecision(data, null, { ...policyRef.current, requireVerifiedReceipt: false }, historyRef.current),
      }, valid, publish);
      if (valid() && result) {
        const remaining = Math.min(TIMEOUT, policyRef.current.maxEvidenceAgeHours * 3_600_000) - (performance.now() - started);
        if (!(remaining > 0)) { publish(assessment('revalidation-required', 'The freshness budget ended before the coordinated check completed.')); return; }
        leased = true;
        setOutcome({ key: requestKey, value: result.assessment, inputHash: result.data.inputHash, source: result.data });
        // A monotonic, conservative lease starts after a bounded check. Tab resume also invalidates it below.
        timer.current && clearTimeout(timer.current);
        timer.current = setTimeout(() => { sequence.current++; invalidateDecisionRef.current(); setOutcome(null); setClock(x => x + 1); }, remaining);
      }
    } catch { publish(assessment('error-or-timeout', 'The coordinated read failed. No recommendation is retained.')); }
    finally { if (valid()) { running.current = false; setBusy(false); if (!leased && timer.current) clearTimeout(timer.current); } }
  };
  useEffect(() => {
    const invalidate = () => {
      const wasRunning = running.current;
      sequence.current++; running.current = false; setBusy(false); setOutcome(null); setClock(x => x + 1);
      if (timer.current) clearTimeout(timer.current);
      if (wasRunning) invalidateAnalysisRef.current();
      else invalidateDecisionRef.current();
    };
    const visible = () => { if (document.visibilityState === 'visible') invalidate(); };
    window.addEventListener('online', invalidate); window.addEventListener('focus', invalidate); document.addEventListener('visibilitychange', visible);
    return () => { window.removeEventListener('online', invalidate); window.removeEventListener('focus', invalidate); document.removeEventListener('visibilitychange', visible); };
  }, []);
  let view = outcome?.key === key && (!outcome.inputHash || outcome.inputHash === snapshot?.inputHash) && (!outcome.source || outcome.source === snapshot) ? outcome.value : classify(snapshot, decision);
  if (clock && !outcome && view.state !== 'analysis-required') view = assessment('revalidation-required', 'Recheck after elapsed time, inactivity or reconnection.');
  const evidence = signals.scope === scope ? Object.values(signals.signals) : [];
  const blocked = evidence.find(signal => ['invalid', 'stale', 'unknown'].includes(signal.status));
  const blockedStatus = blocked?.status ?? null;
  const blockedReason = blocked?.reason ?? null;
  useLayoutEffect(() => { if (blockedStatus && !busy) invalidateDecisionRef.current(); }, [blockedStatus, blockedReason, scope, busy]);
  if (blocked) view = assessment(blocked.status === 'unknown' ? 'insufficient-evidence' : blocked.status === 'stale' ? 'revalidation-required' : 'evidence-invalidated', blocked.reason);
  else if (evidence.some(signal => signal.status === 'risk') && view.state === 'healthy') view = assessment('risk-detected', 'Incident recurrence evidence needs review alongside the schedule.');
  // Surface live (never synthetic) historical miscalibration without overriding cryptographic blockers.
  const liveMiscalibrated = history && history.evidenceSource === 'jira-history' && !lab.scenario
    ? (history.calibration?.miscalibratedMethods ?? (['estimate', 'cycleTime', 'throughput', 'hybrid'] as const).filter((m) => {
        const rep = calibrationReport(history.accuracy, m, 'jira');
        return rep.state === 'reported' && rep.coverage.some((c) => c.verdict !== 'consistent');
      }))
    : [];
  if (liveMiscalibrated.length > 0 && view.state === 'healthy') {
    view = assessment('risk-detected', `Historical calibration detected miscalibration for ${liveMiscalibrated.join(', ')}. Review deadline ranges before relying on forecasts.`);
  }
  if (lab.error) view = assessment('error-or-timeout', lab.error);
  return <section className="panel" data-testid="decision-immune" aria-label="Decision immune assessment" aria-busy={busy}>
    <div className="panel-heading"><div><div className="section-overline">Decision immune system</div><h2>Decision immune assessment</h2></div><span className="panel-tag">Read-only</span></div>
    <p role="status"><strong data-testid="immune-state">{view.state.replaceAll('-', ' ')}</strong>. {view.reason}</p>{view.recommendation && <p><strong>For human review</strong> {view.recommendation}</p>}
    <div className="receipt-actions"><button className="button" type="button" disabled={busy || lab.loading || !lab.live || !lab.projectKeys.length || !!lab.invalidAssumptionKeys.length} onClick={() => void run()}>Refresh and assess decision</button>{busy && <button className="button" type="button" onClick={cancel}>Cancel local assessment</button>}
      <button className="button" type="button" onClick={() => onNavigate('decision-lab', 'intelligence')}>Review recovery analysis</button><button className="button" type="button" onClick={() => onNavigate('decision-trust')}>Review Passport, Digital Twin and release evidence</button></div>
    <details className="help"><summary>Assessment boundaries</summary><p>Assessed on open from current page evidence. Explicit refresh makes at most four existing authorized read-only calls and verifies mathematical integrity and freshness. No continuous monitoring is active. Signatures, provider facts and execution authority require their existing separate checks. An interruption, input change or failed check withdraws this assessment. {lab.scenario ? 'This is a synthetic scenario.' : 'Jira reads use the existing server permission checks.'}</p></details>
    <ContinuousAssuranceStatus recheck={recheck} disabled={busy || lab.loading} />
    <AdaptiveIntelligencePanel
      input={{
        immuneState: view.state,
        immuneReason: view.reason,
        recommendation: view.recommendation ?? null,
        isSynthetic: !!lab.scenario,
        recheckState: recheck.snapshot?.state ?? null,
        evidenceStatuses: evidence.map((signal, index) => ({ kind: `signal-${index + 1}`, status: signal.status, reason: signal.reason })),
        hasError: !!lab.error,
        errorText: lab.error ?? null,
        busy,
      }}
      onNavigate={onNavigate}
    />
    <UnifiedReleaseDossier
      scope={scope}
      isScenario={!!lab.scenario}
      analysis={snapshot ?? null}
      receipt={receiptOf(outcome?.source ?? snapshot ?? null)}
      receiptVerified={outcome?.key === key && !!outcome.source && view.state === 'healthy'}
      immuneState={view.state}
      recheckState={recheck.snapshot?.state ?? null}
      recoveryEvaluated={!!recovery.view}
      recoveryPlanCount={(recovery.view?.alternatives.length ?? 0) + (recovery.view?.combined?.plans.length ?? 0)}
      history={history}
      seed={/^\d{1,10}$/.test(String(lab.seed)) ? Number(lab.seed) : null}
      deadline={lab.deadline}
      projectKeys={lab.projectKeys}
    />
  </section>;
}

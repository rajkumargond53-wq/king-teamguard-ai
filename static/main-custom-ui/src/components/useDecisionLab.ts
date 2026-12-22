import { useEffect, useMemo, useRef, useState } from 'react';
import { jiraApi } from '../lib/api';
import { downloadText } from '../lib/share';
import { useFeedback } from './Feedback';
import type { DecisionAnalysisResponseV1, DurationAssumptionInput, RecoveryOptions, Scenario } from '../types';
import { layoutDependencyGraph } from './graphLayout';
import type { MathReceiptV1 } from '../../../../src/quant/phase3b';

/** Summarize a finished run from the state the engine returned, without rewording a partial result as success. */
function describeRun({ state, phase3b, phase4a, graph }: DecisionAnalysisResponseV1, scope: string) {
  if (state !== 'complete') return { tone: 'warning' as const, title: 'Analysis returned no forecast', detail: `Evidence state: ${state.replaceAll('-', ' ')}.`, scope };
  const parts = [phase3b && `${phase3b.mode} ${phase3b.state.replaceAll('-', ' ')}`, phase4a && `proposals ${phase4a.state.replaceAll('-', ' ')}`].filter(Boolean);
  return { tone: 'positive' as const, title: 'Analysis complete', detail: `${graph.nodeCount} issues, ${graph.edgeCount} blocking links${parts.length ? `; ${parts.join('; ')}` : ''}.`, scope };
}

/** Starting values for the typed inputs. A context switch restores exactly these. */
const DEFAULTS = { seed: '314159', chaosId: 'key-engineer-absence', shockDays: '1', deadlineWeight: '0.5', scopeWeight: '0.3', overtimeLimit: '0', utility: '{"deadlineSuccess":1,"completionDayPenalty":0.1,"retainedIssue":0.1}', approval: 'human' as const };
const defaultDeadline = (scenario: Scenario | null) => scenario?.deadline.slice(0, 10) ?? '';

export const VIEW_LIMIT = 50;
export type ReceiptSource = 'current' | 'external';
export type VerificationStatus = 'loading' | 'verified' | 'tampered' | 'invalid' | 'unsupported-version' | 'failed';
/**
 * Owns every piece of Decision Lab state. App calls this once and keeps it
 * alive while other workspaces are displayed, so scenario inputs and current
 * results survive navigation. A project switch still invalidates everything
 * project-specific, even when the Decision Lab itself is not on screen.
 */
export function useDecisionLab(projectKeys: string[], live: boolean, scenario: Scenario | null = null, identityEpoch = 0) {
  const { notify } = useFeedback();
  const [analysis, setAnalysis] = useState<DecisionAnalysisResponseV1 | null>(null);
  const [editorIssues, setEditorIssues] = useState<DecisionAnalysisResponseV1['evidence']['issues']>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deadline, setDeadline] = useState('');
  const [seed, setSeed] = useState(DEFAULTS.seed);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [assumptionPage, setAssumptionPage] = useState(0);
  const [assumptions, setAssumptions] = useState<Record<string, { optimistic: string; likely: string; pessimistic: string }>>({});
  // Names the whole context: mode, scenario, projects and the signed-in identity.
  // The epoch counts identity changes seen by the server, not who the user is.
  const selectionKey = useMemo(() => JSON.stringify([scenario ? 'synthetic' : 'live', scenario?.id ?? null, identityEpoch, [...projectKeys].sort()]), [projectKeys, scenario, identityEpoch]);
  // Updated during render, so a reply can compare its own context with the newest one.
  const activeContext = useRef(selectionKey);
  activeContext.current = selectionKey;
  // The scenario uses its own resolver. Its keys are never sent to a Jira request.
  const analyze = scenario ? jiraApi.analyzeScenario : jiraApi.analyze;
  const requestSequence = useRef(0);
  const decisionRevision = useRef(0);
  const [analysisSelectionKey, setAnalysisSelectionKey] = useState('');
  const [chaosId, setChaosId] = useState(DEFAULTS.chaosId);
  const [shockIssueKeys, setShockIssueKeys] = useState('');
  const [shockDays, setShockDays] = useState(DEFAULTS.shockDays);
  const [shockRationale, setShockRationale] = useState('');
  const [availableDays, setAvailableDays] = useState('');
  const [minimumJson, setMinimumJson] = useState('{}');
  const [importedReceiptJson, setImportedReceiptJson] = useState('');
  // One slot per receipt. Checking a pasted receipt says nothing about the current
  // one, so it must not replace what is known about it.
  const [receiptVerifications, setReceiptVerifications] = useState<Partial<Record<ReceiptSource, { status: VerificationStatus; reason: string; checkedAt: string }>>>({});
  const setReceiptVerification = (next: { source: ReceiptSource; status: VerificationStatus; reason: string }) => setReceiptVerifications((current) => ({ ...current, [next.source]: { status: next.status, reason: next.reason, checkedAt: new Date().toISOString() } }));
  const clearReceiptVerification = (source?: ReceiptSource) => setReceiptVerifications((current) => source ? { ...current, [source]: undefined } : {});
  const [receiptMessage, setReceiptMessage] = useState<string | null>(null);
  const [phase3bOpen, setPhase3bOpen] = useState(false);
  const [phase4aOpen, setPhase4aOpen] = useState(false);
  const [optionalScopeKeys, setOptionalScopeKeys] = useState('');
  const [mandatoryScopeKeys, setMandatoryScopeKeys] = useState('');
  const [interventionsJson, setInterventionsJson] = useState('[]');
  const [deadlineWeight, setDeadlineWeight] = useState(DEFAULTS.deadlineWeight);
  const [scopeWeight, setScopeWeight] = useState(DEFAULTS.scopeWeight);
  const [overtimeLimit, setOvertimeLimit] = useState(DEFAULTS.overtimeLimit);
  const [utilityJson, setUtilityJson] = useState(DEFAULTS.utility);
  const [costAmount, setCostAmount] = useState('');
  const [costCurrency, setCostCurrency] = useState('');
  const [costRationale, setCostRationale] = useState('');
  const [costLimit, setCostLimit] = useState('');
  const [minimumProbability, setMinimumProbability] = useState('');
  const [approvalLevel, setApprovalLevel] = useState<'none'|'human'|'dual'>(DEFAULTS.approval);
  const [decisionMessage, setDecisionMessage] = useState<string | null>(null);

  const invalidateDecisionResult = () => {
    decisionRevision.current += 1;
    setAnalysis((current) => current ? { ...current, phase4a: undefined, recovery: undefined, intelligence: undefined, intelligenceInput: undefined } : current);
    setDecisionMessage(null);
  };

  const invalidateAnalysis = () => {
    requestSequence.current += 1;
    decisionRevision.current += 1;
    setAnalysis(null); setAnalysisSelectionKey(''); setError(null); setLoading(false);
    clearReceiptVerification(); setReceiptMessage(null);
  };

  useEffect(() => {
    requestSequence.current += 1;
    decisionRevision.current += 1;
    setAnalysis(null); setAnalysisSelectionKey(''); setError(null); setLoading(false); setEditorIssues([]);
    setAssumptions({}); setAssumptionPage(0); setFocusedKey(null);
    clearReceiptVerification(); setReceiptMessage(null); setImportedReceiptJson('');
    setPhase3bOpen(false);
    setPhase4aOpen(false);
    // These inputs name issues or costs from the previous selection.
    setShockIssueKeys(''); setShockRationale(''); setMinimumJson('{}');
    setOptionalScopeKeys(''); setMandatoryScopeKeys(''); setInterventionsJson('[]');
    setCostAmount(''); setCostCurrency(''); setCostRationale('');
    // The rest name no issue, but a value typed for one context is still not an
    // assumption of the next. A synthetic deadline must not follow the user to Jira.
    setDeadline(defaultDeadline(scenario)); setSeed(DEFAULTS.seed);
    setChaosId(DEFAULTS.chaosId); setShockDays(DEFAULTS.shockDays); setAvailableDays('');
    setDeadlineWeight(DEFAULTS.deadlineWeight); setScopeWeight(DEFAULTS.scopeWeight);
    setOvertimeLimit(DEFAULTS.overtimeLimit); setUtilityJson(DEFAULTS.utility);
    setCostLimit(''); setMinimumProbability(''); setApprovalLevel(DEFAULTS.approval);
    setDecisionMessage(null);
    // `scenario` is part of selectionKey, so it is not a separate dependency.
  }, [selectionKey]);

  const assumptionInputs: DurationAssumptionInput[] = [];
  const invalidAssumptionKeys: string[] = [];
  for (const [issueKey, values] of Object.entries(assumptions)) {
    const parsed = [values.optimistic, values.likely, values.pessimistic].map((value) => value.trim() ? Number(value) : NaN);
    if (parsed.some((value) => !Number.isFinite(value) || value < 0 || value > 3650) || parsed[0] > parsed[1] || parsed[1] > parsed[2]) invalidAssumptionKeys.push(issueKey);
    else assumptionInputs.push({ issueKey, optimisticDays: parsed[0], mostLikelyDays: parsed[1], pessimisticDays: parsed[2] });
  }

  const run = async (phase3b?: Record<string, unknown>, phase4a?: Record<string, unknown>, receiptSource?: ReceiptSource, recovery?: RecoveryOptions, intelligence?: Record<string, unknown>) => {
    if (!live || projectKeys.length === 0) return;
    // Receipt verification uses the receipt's own seed inside the backend verifier.
    // Current scenario inputs must not block an explicitly imported historical receipt.
    const parsedSeed = receiptSource ? 0 : Number(seed);
    if (!Number.isSafeInteger(parsedSeed) || parsedSeed < 0 || parsedSeed > 0xffffffff) { invalidateAnalysis(); setError('Seed must be an integer from 0 to 4294967295.'); return; }
    if (!receiptSource && invalidAssumptionKeys.length) { invalidateAnalysis(); setError(`Complete valid O/M/P values (0–3650 days, O ≤ M ≤ P) for ${invalidAssumptionKeys.join(', ')} before analysis.`); return; }
    const requestId = ++requestSequence.current;
    const requestedDecisionRevision = phase4a || recovery || intelligence ? decisionRevision.current : null;
    const requestedProjects = selectionKey;
    if (!receiptSource) {
      setAnalysis(null); setAnalysisSelectionKey(''); clearReceiptVerification(); setReceiptMessage(null);
    } else {
      setReceiptVerification({ source: receiptSource, status: 'loading', reason: 'Checking the receipt against the current authorized Jira snapshot and deterministic engine.' });
    }
    const deadlineUtc = !receiptSource && deadline ? `${deadline}T23:59:59.000Z` : null;
    setLoading(true); setError(null);
    const scope = projectKeys.join(', ');
    try {
      const result = intelligence ? await analyze(projectKeys, parsedSeed, deadlineUtc, assumptionInputs, undefined, undefined, undefined, intelligence)
        : recovery ? await analyze(projectKeys, parsedSeed, deadlineUtc, assumptionInputs, undefined, undefined, recovery)
        : phase3b || phase4a ? await analyze(projectKeys, parsedSeed, deadlineUtc, receiptSource ? [] : assumptionInputs, phase3b, phase4a)
        : await analyze(projectKeys, parsedSeed, deadlineUtc, assumptionInputs);
      if (requestId !== requestSequence.current || requestedProjects !== activeContext.current || (requestedDecisionRevision !== null && requestedDecisionRevision !== decisionRevision.current)) return;
      if (receiptSource) {
        if (!result.ok) {
          setReceiptVerification({ source: receiptSource, status: result.error.code === 'INVALID_RECEIPT' ? 'invalid' : 'failed', reason: `Verification request failed: ${result.error.message}` });
        } else {
          const verification = result.data.phase3b?.verification;
          const supported = ['verified', 'tampered', 'invalid', 'unsupported-version', 'failed'];
          const verdict = verification && supported.includes(verification.status)
            ? verification : { status: 'failed' as const, reason: 'The resolver returned no supported verification decision.' };
          setReceiptVerification({ source: receiptSource, ...verdict });
          notify({ tone: verdict.status === 'verified' ? 'positive' : 'critical', title: `Receipt check: ${verdict.status.replaceAll('-', ' ')}`, detail: receiptSource === 'current' ? 'Current analysis receipt.' : 'Pasted receipt.', scope });
          return result.data;
        }
      } else if (!result.ok) {
        setError(result.error.message);
        notify({ tone: 'critical', title: 'Analysis failed', detail: result.error.message, scope });
      } else {
        setAnalysis(result.data); setAnalysisSelectionKey(requestedProjects); setEditorIssues(result.data.evidence.issues);
        notify(describeRun(result.data, scope));
        if (phase3b?.mode === 'receipt' && !result.data.phase3b?.result) {
          setReceiptMessage(result.data.phase3b?.completion === 'receipt-size-limit' ? 'The generated evidence exceeds the 512 KiB receipt limit. Select fewer projects.' : 'A receipt was not generated because the live analysis was incomplete.');
        }
        return result.data;
      }
    } catch {
      if (requestId !== requestSequence.current || requestedProjects !== activeContext.current || (requestedDecisionRevision !== null && requestedDecisionRevision !== decisionRevision.current)) return;
      if (receiptSource) setReceiptVerification({ source: receiptSource, status: 'failed', reason: 'Verification could not reach the Jira resolver. Retry after the connection recovers.' });
      else {
        setError('Quantitative analysis could not reach the Jira resolver. Retry to request live evidence again.');
        notify({ tone: 'critical', title: 'Analysis failed', detail: 'The resolver could not be reached.', scope });
      }
    } finally { if (requestId === requestSequence.current) setLoading(false); }
  };

  const runFeasibility = () => {
    try { void run({ mode: 'feasibility', guaranteedMinimumDays: JSON.parse(minimumJson), availableDeadlineDays: availableDays.trim() ? Number(availableDays) : null }); }
    catch { setError('Guaranteed minimum durations must be valid JSON keyed by Jira issue key.'); }
  };
  const runDecisionOptimizer = () => {
    invalidateDecisionResult();
    if (!analysis || analysis.state !== 'complete' || analysis.retrieval.state !== 'complete') { setDecisionMessage('A complete analysis is required before evaluating proposals.'); return; }
    try {
      const issueKeys = analysis.evidence.issues.map((item) => item.key);
      const optional = new Set(optionalScopeKeys.split(',').map((key) => key.trim()).filter(Boolean));
      const mandatory = new Set(mandatoryScopeKeys.split(',').map((key) => key.trim()).filter(Boolean));
      if ([...optional, ...mandatory].some((key) => !issueKeys.includes(key)) || [...optional].some((key) => mandatory.has(key))) throw new Error('Scope labels must use distinct keys from this authorized Jira snapshot.');
      const scopeClassifications = Object.fromEntries(issueKeys.map((key) => [key, mandatory.has(key) ? 'mandatory' : optional.has(key) ? 'optional' : 'unclassified']));
      const interventions = JSON.parse(interventionsJson);
      const utility = JSON.parse(utilityJson);
      if (!Array.isArray(interventions) || !utility || typeof utility !== 'object') throw new Error('Interventions and utility must be valid structured JSON.');
      const minDeadline = minimumProbability.trim() ? Number(minimumProbability) : null;
      if (!Number.isFinite(Number(deadlineWeight)) || !Number.isFinite(Number(scopeWeight)) || Number(deadlineWeight)<0 || Number(scopeWeight)<0 || Number(deadlineWeight)+Number(scopeWeight)>1 || !Number.isFinite(Number(overtimeLimit)) || Number(overtimeLimit)<0 || (minDeadline!==null&&(!Number.isFinite(minDeadline)||minDeadline<0||minDeadline>1)) || (costAmount.trim()&&(!Number.isFinite(Number(costAmount))||Number(costAmount)<0||!costCurrency.trim()||!costRationale.trim())) || (costLimit.trim()&&(!Number.isFinite(Number(costLimit))||Number(costLimit)<0))) throw new Error('Review the objective weights and policy thresholds; cost evidence needs a non-negative amount, currency, and rationale.');
      const request = { schemaVersion: '1.0.0', seed: Number(seed) >>> 0, retrievalState: 'complete', scopeClassifications, interventions, maxOvertimeDays: Number(overtimeLimit), deadlinePriority: Number(deadlineWeight), scopePriority: Number(scopeWeight), utility, ...(costAmount.trim() ? { costEvidence: { currency: costCurrency.trim(), amount: Number(costAmount), rationale: costRationale.trim(), source: 'explicit-user-input' } } : {}), policy: { schemaVersion: '1.0.0', minDeadlineProbability: minDeadline, protectMandatoryScope: true, maxOvertimeDays: Number(overtimeLimit), maxCostExposure: costLimit.trim() ? Number(costLimit) : null, requiredApproval: approvalLevel, requireCompleteEvidence: true, requireVerifiedReceipt: false } };
      void run(undefined, { mode: 'optimize', request });
    } catch (reason) { invalidateDecisionResult(); setDecisionMessage(reason instanceof Error ? reason.message : 'Decision request is malformed.'); }
  };
  const runReceiptVerification = (source: ReceiptSource, json: string) => {
    if (new TextEncoder().encode(json).byteLength > 512 * 1024) {
      setReceiptVerification({ source, status: 'invalid', reason: 'Receipt exceeds the 512 KiB verification limit.' }); return;
    }
    try { return run({ mode: 'receipt', receipt: JSON.parse(json) }, undefined, source); }
    catch { setReceiptVerification({ source, status: 'invalid', reason: 'Math receipt is not valid JSON.' }); }
  };

  const editImportedReceipt = (json: string) => {
    setImportedReceiptJson(json);
    if (!receiptVerifications.external) return;
    if (receiptVerifications.external.status === 'loading') {
      requestSequence.current += 1;
      setLoading(false);
    }
    clearReceiptVerification('external');
  };

  const copyReceipt = async (json: string) => {
    const generation = requestSequence.current;
    let message: string;
    try { await navigator.clipboard.writeText(json); message = 'Receipt JSON copied to clipboard.'; }
    catch { message = 'Clipboard access is unavailable. Select and copy the receipt JSON manually.'; }
    if (generation === requestSequence.current) setReceiptMessage(message);
  };

  const downloadReceipt = (json: string) => {
    downloadText(json, 'teamguard-math-receipt.json', 'application/json');
  };

  const visibleKeys = useMemo(() => {
    if (!analysis) return [];
    const ordered = [...analysis.graph.topologicalOrder];
    const included = new Set(ordered);
    for (const item of analysis.evidence.issues) if (!included.has(item.key)) ordered.push(item.key);
    return ordered.slice(0, VIEW_LIMIT);
  }, [analysis]);
  const visibleSet = useMemo(() => new Set(visibleKeys), [visibleKeys]);
  const issueByKey = useMemo(() => new Map(analysis?.evidence.issues.map((item) => [item.key, item]) ?? []), [analysis]);
  const timings = useMemo(() => new Map(analysis?.cpm?.state === 'computed' ? analysis.cpm.nodeTimings.map((item) => [item.issueKey, item]) : []), [analysis]);
  const critical = useMemo(() => new Set(analysis?.cpm?.state === 'computed' ? analysis.cpm.nodeTimings.filter((item) => item.critical).map((item) => item.issueKey) : []), [analysis]);
  const reachable = (origin: string, reverse: boolean) => {
    const found = new Set<string>(); const queue = [origin];
    while (queue.length) {
      const key = queue.shift()!;
      for (const edge of analysis?.evidence.dependencies ?? []) {
        const next = reverse ? (edge.successor === key ? edge.predecessor : null) : (edge.predecessor === key ? edge.successor : null);
        if (next && !found.has(next)) { found.add(next); queue.push(next); }
      }
    }
    return found;
  };
  const upstream = focusedKey ? reachable(focusedKey, true) : new Set<string>();
  const downstream = focusedKey ? reachable(focusedKey, false) : new Set<string>();
  const visibleEdges = (analysis?.evidence.dependencies ?? []).filter((edge) => visibleSet.has(edge.predecessor) && visibleSet.has(edge.successor));
  const layout = useMemo(() => layoutDependencyGraph(visibleKeys, visibleEdges, analysis?.cpm?.state === 'computed' ? analysis.cpm.nodeTimings : []), [visibleKeys, analysis]);
  const visibleAnalysis = analysisSelectionKey === selectionKey ? analysis : null;
  const currentReceipt = visibleAnalysis?.phase3b?.mode === 'receipt' ? visibleAnalysis.phase3b.result as MathReceiptV1 | null : null;
  const currentReceiptJson = currentReceipt ? JSON.stringify(currentReceipt, null, 2) : '';
  const missingEstimateIssues = editorIssues.filter((item) => item.estimateSeconds === null);
  const assumptionPageCount = Math.max(1, Math.ceil(editorIssues.length / 25));
  const visibleEditorIssues = editorIssues.slice(assumptionPage * 25, assumptionPage * 25 + 25);

  const setValue = (key: string, field: 'optimistic' | 'likely' | 'pessimistic', value: string) => {
    invalidateAnalysis();
    setAssumptions((current) => {
      const existing = current[key] ?? { optimistic: '', likely: '', pessimistic: '' };
      return { ...current, [key]: { ...existing, [field]: value } };
    });
  };

  const startOverride = (key: string) => {
    const jiraDays = editorIssues.find((item) => item.key === key)?.estimateSeconds;
    const original = jiraDays === null || jiraDays === undefined ? '' : String(jiraDays / 28800);
    invalidateAnalysis();
    setAssumptions((current) => ({ ...current, [key]: { optimistic: original, likely: original, pessimistic: original } }));
  };
  const clearOverride = (key: string) => {
    invalidateAnalysis();
    setAssumptions((current) => { const next = { ...current }; delete next[key]; return next; });
  };

  const hasUnsavedInputs = Object.keys(assumptions).length > 0 || interventionsJson.trim() !== '[]';

  return {
    scenario, analyze, assumptionInputs, invalidAssumptionKeys, hasUnsavedInputs, live, projectKeys, analysis, editorIssues, error, loading, deadline, setDeadline, seed, setSeed, focusedKey, setFocusedKey, assumptionPage, setAssumptionPage, assumptions, selectionKey, analysisSelectionKey, chaosId, setChaosId, shockIssueKeys, setShockIssueKeys, shockDays, setShockDays, shockRationale, setShockRationale, availableDays, setAvailableDays, minimumJson, setMinimumJson, importedReceiptJson, receiptVerifications, receiptMessage, phase3bOpen, setPhase3bOpen, phase4aOpen, setPhase4aOpen, optionalScopeKeys, setOptionalScopeKeys, mandatoryScopeKeys, setMandatoryScopeKeys, interventionsJson, setInterventionsJson, deadlineWeight, setDeadlineWeight, scopeWeight, setScopeWeight, overtimeLimit, setOvertimeLimit, utilityJson, setUtilityJson, costAmount, setCostAmount, costCurrency, setCostCurrency, costRationale, setCostRationale, costLimit, setCostLimit, minimumProbability, setMinimumProbability, approvalLevel, setApprovalLevel, decisionMessage, invalidateDecisionResult, invalidateAnalysis, run, runFeasibility, runDecisionOptimizer, runReceiptVerification, editImportedReceipt, copyReceipt, downloadReceipt, visibleKeys, issueByKey, timings, critical, upstream, downstream, layout, visibleAnalysis, currentReceipt, currentReceiptJson, missingEstimateIssues, assumptionPageCount, visibleEditorIssues, setValue, startOverride, clearOverride,
  };
}

export type DecisionLabController = ReturnType<typeof useDecisionLab>;

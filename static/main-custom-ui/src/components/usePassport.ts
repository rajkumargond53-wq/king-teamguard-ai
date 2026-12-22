import { useImmuneEvidence } from '../immune/EvidenceSignals';
import { useEffect, useRef, useState } from 'react';
import type { PolicyReview } from '../../../../src/quant/policy-review';
import type { AuditEvent } from '../../../../src/governance/contracts';
import type { BoundRecord } from '../../../../src/governance/evidence';
import type { Candidate, Passport } from '../../../../src/passport/spec';
import { jiraApi } from '../lib/api';
import type { RecoveryView } from '../lib/recoveryView';
import type { DecisionLabController } from './useDecisionLab';

type Runtime = typeof import('../lib/passportRuntime');
const load = (): Promise<Runtime> => import('../lib/passportRuntime');

export type PassportState = {
  passport: Passport | null; busy: boolean; message: string;
  /** What the last export left out, in plain words. */
  omitted: string[];
  build: () => Promise<void>;
  /** The solver input that matches this passport. Z3 evidence must be made from exactly this. Null before a passport exists. */
  solverInput: () => Promise<string | null>;
  /** Checks Z3 evidence against this passport and, if it holds, returns a new passport that carries it. */
  attachSolver: (text: string) => Promise<{ ok: boolean; message: string }>;
  /** Verifies text that a person supplied. Reads nothing from Jira and writes nothing. */
  verifyText: (text: string, signature?: import('../lib/passportRuntime').SignatureSettings, options?: { scope?: string; owner?: string; shouldPublish?: () => boolean }) => Promise<{ result: import('../lib/passportRuntime').Verification | null; problem: string | null }>;
  runtime: () => Promise<Runtime>;
};

/** Candidates the policy review also covers. The review is the evidence; the candidate list is how a person reads it. */
function candidatesOf(view: RecoveryView | null, review: PolicyReview): Candidate[] {
  const all = [...(view?.alternatives ?? []), ...(view?.combined?.plans ?? [])];
  const known = new Set(review.plans.map((plan) => plan.id));
  return all.filter((plan) => known.has(plan.id)).map((plan) => ({ id: plan.id, label: plan.label, outcome: { p50Days: plan.outcome.p50Days, p80Days: plan.outcome.p80Days, p95Days: plan.outcome.p95Days, deadlineProbability: plan.outcome.deadlineProbability } }));
}

/**
 * Builds a passport from what the page already holds, plus one read-only server call for the
 * audit evidence. Nothing is stored, and no write is sent anywhere. The passport lives in memory
 * until the person downloads or copies it.
 */
export function usePassport(lab: DecisionLabController, view: RecoveryView | null): PassportState {
  const immune = useImmuneEvidence();
  const immuneScopeRef = useRef(immune.scope); immuneScopeRef.current = immune.scope;
  const [passport, setPassport] = useState<Passport | null>(null); const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''); const [omitted, setOmitted] = useState<string[]>([]);
  const epoch = useRef(0);
  // A passport must not outlive the analysis it was made from.
  useEffect(() => { epoch.current += 1; setPassport(null); setMessage(''); setOmitted([]); setBusy(false); }, [lab.selectionKey, lab.currentReceiptJson]);

  const build = async () => {
    const receipt = lab.currentReceipt;
    if (!receipt) { setMessage('Create a math receipt first. The passport is built around it.'); return; }
    const mine = ++epoch.current; setBusy(true); setMessage(''); const left: string[] = [];
    try {
      const runtime = await load();
      const review = view?.policy?.review ?? null;
      if (!review) left.push('Policy trace and recovery candidates: no policy check exists for this selection.');
      let audit: Parameters<Runtime['buildPassport']>[0]['audit'] = null;
      if (lab.scenario || !lab.live) left.push('Audit and approval evidence: only a live site has an audit ledger.');
      else {
        const reply = await jiraApi.verifyGovernanceTemporalTrace().catch(() => null);
        const data = reply?.ok ? reply.data : null;
        const events: AuditEvent[] = data?.events ?? [];
        if (!data?.ledger?.valid || !events.length) left.push('Audit and approval evidence: the ledger could not be verified, was empty, or needs a Jira administrator.');
        else audit = { tenantId: events[0].tenantId, head: { sequence: data.ledger.sequence, headHash: data.ledger.headHash }, events, records: (data.records ?? []) as BoundRecord[] };
      }
      const made = runtime.buildPassport({ createdAt: new Date().toISOString(), receipt, assumptions: lab.scenario ? ['Synthetic scenario: the data is made up.'] : [], review, candidates: review ? candidatesOf(view, review) : [], manifest: runtime.manifest, intelligence: lab.visibleAnalysis?.intelligence?.state === 'complete' && lab.visibleAnalysis.intelligenceInput ? { input: lab.visibleAnalysis.intelligenceInput, result: lab.visibleAnalysis.intelligence } : null, audit });
      if (mine !== epoch.current) return;
      setPassport(made); setOmitted(left); setMessage('Passport created in this page. Nothing was saved or sent.');
    } catch { if (mine === epoch.current) setMessage('The passport could not be created. Nothing was changed.'); }
    finally { if (mine === epoch.current) setBusy(false); }
  };
  const runtime = load;
  const solverInput = async () => { if (!passport) return null; const rt = await load(); return JSON.stringify(rt.solverInputOfPassport(passport), null, 2); };
  const attachSolver = async (text: string) => {
    if (!passport) return { ok: false, message: 'Create a passport first. The evidence has to answer questions about its content.' };
    const rt = await load(); const parsed = rt.parseEvidence(text); if (!parsed.evidence) return { ok: false, message: parsed.error ?? 'The file could not be read.' };
    const report = rt.checkEvidence(parsed.evidence, rt.solverInputOfPassport(passport));
    if (!report.ok) return { ok: false, message: `The evidence was not attached. ${report.items.find((item) => item.state === 'FAIL')?.detail ?? ''}` };
    if (!report.items.some((item) => item.id === 'queries' && item.state === 'PASS')) return { ok: false, message: 'The evidence answers different questions than this passport asks, so it was not attached.' };
    epoch.current += 1; setPassport(rt.attachSolver(passport, parsed.evidence)); return { ok: true, message: 'The evidence was attached to a new copy of the passport. Verify it to see how far it can be trusted.' };
  };
  const verifyText = async (text: string, signature?: import('../lib/passportRuntime').SignatureSettings, options?: { scope?: string; owner?: string; shouldPublish?: () => boolean }) => {
    const scope = options?.scope ?? immune.scope;
    const rt = await load(); const checked = await rt.verifyWithSignature(text, signature ?? rt.NO_SIGNATURE_SETTINGS);
    const active = (options?.shouldPublish ? options.shouldPublish() : true) && immuneScopeRef.current === scope;
    if (active) {
      immune.publish(scope, 'passport', { status: checked.problem || !checked.result || checked.result.summary.verdict === 'REJECTED' || checked.result.summary.evidenceIntegrity !== 'INTACT' || checked.result.components.some(component => component.id === 'signature' && ['FAILED', 'VIOLATION'].includes(component.status)) ? 'invalid' : 'checked', reason: 'Review the existing Passport, mathematical and signature verification findings. Verification never authorizes execution.' }, options?.owner);
    }
    return checked;
  };
  return { passport, busy, message, omitted, build, solverInput, attachSolver, verifyText, runtime };
}

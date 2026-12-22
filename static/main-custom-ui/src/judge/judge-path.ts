/**
 * Judge Experience: a three-minute guided evaluation over the EXISTING engines.
 *
 * This module is pure. It computes nothing new about a release: every figure it shows is read
 * from results the page already holds (the verdict, the Monte Carlo forecast, the recovery
 * search, the receipt check, the Decision Passport). A step is "done" only when the page holds
 * its result, and "viewed" when the result lives inside a panel this page cannot read (the
 * judge opened it, nothing more is claimed). Nothing here sends a request or writes anywhere.
 */
import type { Verdict } from '../../../../src/quant/verdict';

export type JudgeMode = 'sandbox' | 'live';
export type JudgeStepId = 'verdict' | 'immune' | 'rescue' | 'twin' | 'receipt' | 'passport' | 'forensics';
export type StepStatus = 'done' | 'viewed' | 'next' | 'open' | 'waiting' | 'unavailable';
export type ReceiptState = 'verified' | 'rejected' | 'loading' | 'unchecked' | 'none';

/** What the page already knows. Built by the App from existing controllers. */
export type JudgeSnapshot = {
  mode: JudgeMode;
  /** True when the synthetic scenario is the open context. */
  synthetic: boolean;
  /** False in the local demo route, where no resolver exists. */
  resolverAvailable: boolean;
  projectCount: number;
  busy: boolean;
  analysisState: string | null;
  verdict: Verdict | null;
  reasons: string[];
  cautions: string[];
  improve: string[];
  probability: number | null;
  target: number | null;
  deadline: string | null;
  p50Days: number | null;
  p80Days: number | null;
  p95Days: number | null;
  runCount: number | null;
  issueCount: number | null;
  linkCount: number | null;
  recoverySearched: boolean;
  alternatives: number;
  plan: { label: string; from: number | null; to: number | null } | null;
  receipt: ReceiptState;
  passportBuilt: boolean;
  /** Seconds from the one-click start to the verdict, measured by the page. */
  secondsToVerdict: number | null;
  visited: ReadonlySet<JudgeStepId>;
};

export type JudgeStep = {
  id: JudgeStepId; title: string; capability: string; budgetSeconds: number;
  /** What a judge should look for. */
  look: string; status: StepStatus; detail: string; action: string | null;
};

type StepSpec = Omit<JudgeStep, 'status' | 'detail' | 'action'>;
const SPECS: readonly StepSpec[] = [
  { id: 'verdict', title: 'One-click verdict', capability: 'Monte Carlo + critical path forecast, verdict rules', budgetSeconds: 30, look: 'GO, AT RISK, NO-GO or INSUFFICIENT EVIDENCE, with the chance of meeting the deadline and the limits it was judged against.' },
  { id: 'immune', title: 'Decision Immune System', capability: 'Decision Immune System + Continuous Assurance', budgetSeconds: 20, look: 'Whether the assessment still holds, and "Recheck receipt now" for an on-demand recheck. Any change of inputs withdraws it.' },
  { id: 'rescue', title: 'Recovery options', capability: 'Release Rescue search', budgetSeconds: 30, look: 'Which change would save the date, why the others were rejected, and that nothing is written to Jira.' },
  { id: 'twin', title: 'Decision Twin', capability: 'Predictive Decision Twin', budgetSeconds: 25, look: 'Baseline P50/P80/P95 and stress tests. The twin abstains rather than inventing a robust plan.' },
  { id: 'receipt', title: 'Verify the math receipt', capability: 'Receipt verification and recompute (SHA-256 lineage)', budgetSeconds: 25, look: 'The server recalculates the forecast from the receipt and compares every hash.' },
  { id: 'passport', title: 'Decision Passport and tamper test', capability: 'Decision Passport, Integrity Lab', budgetSeconds: 25, look: 'A portable record of the decision; the Integrity Lab changes a copy and shows the check catching it.' },
  { id: 'forensics', title: 'Evidence forensics', capability: 'Evidence Inspector', budgetSeconds: 25, look: 'Each issue’s duration source, the receipt hash and the decision’s evidence in one place.' },
];
export const JUDGE_BUDGET_SECONDS = SPECS.reduce((sum, spec) => sum + spec.budgetSeconds, 0);

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

/** True when the open result belongs to the chosen mode (synthetic for the sandbox, Jira for live). */
export const contextMatches = (s: JudgeSnapshot) => s.synthetic === (s.mode === 'sandbox');

/**
 * A result from the other mode is never credited to this one: the snapshot is read as empty,
 * so a synthetic verdict cannot complete the live path, or the reverse.
 */
function effective(s: JudgeSnapshot): JudgeSnapshot {
  if (contextMatches(s)) return s;
  return { ...s, analysisState: null, verdict: null, reasons: [], cautions: [], improve: [], probability: null, target: null, deadline: null, p50Days: null, p80Days: null, p95Days: null, runCount: null, issueCount: null, linkCount: null, recoverySearched: false, alternatives: 0, plan: null, receipt: 'none', passportBuilt: false, secondsToVerdict: null, visited: new Set() };
}

const hasVerdict = (s: JudgeSnapshot) => s.verdict !== null && s.analysisState === 'complete';

function assess(spec: StepSpec, s: JudgeSnapshot): Pick<JudgeStep, 'status' | 'detail' | 'action'> {
  const visited = s.visited.has(spec.id);
  const needVerdict = { status: 'waiting' as const, detail: 'Needs the verdict from step 1 first.', action: null };
  switch (spec.id) {
    case 'verdict':
      if (hasVerdict(s)) return { status: 'done', detail: `${s.verdict}${s.probability === null ? '' : ` · ${pct(s.probability)} chance of meeting the deadline`}${s.secondsToVerdict === null ? '' : ` · ${s.secondsToVerdict.toFixed(1)} s from the click`}.`, action: 'Show' };
      if (s.busy) return { status: 'open', detail: 'Calculating now. No result is shown until it finishes.', action: null };
      if (!s.resolverAvailable) return { status: 'unavailable', detail: 'The local demo route has no resolver, so no forecast can run here.', action: null };
      if (s.mode === 'sandbox') return { status: 'open', detail: 'Opens the synthetic Enterprise Crisis Lab (28 made-up issues), forecasts it, searches for a rescue and gives the verdict.', action: 'Run it' };
      if (s.synthetic) return { status: 'open', detail: 'The synthetic scenario is open. This returns to your Jira data first; then run the forecast.', action: 'Return to Jira' };
      if (!s.projectCount) return { status: 'open', detail: 'Choose a Jira project you can browse. TeamGuard reads it as you and never changes it.', action: 'Choose project' };
      if (s.analysisState && s.analysisState !== 'complete') return { status: 'open', detail: `The analysis finished as “${s.analysisState.replaceAll('-', ' ')}”. That is a result too: TeamGuard does not invent missing estimates.`, action: 'Show' };
      return { status: 'open', detail: `Forecasts the ${s.projectCount === 1 ? 'selected project' : `${s.projectCount} selected projects`} from Jira estimates and blocking links.`, action: 'Run it' };
    case 'immune':
      if (!hasVerdict(s)) return needVerdict;
      return visited ? { status: 'viewed', detail: 'Opened. Its state is shown in the panel; this guide does not read it.', action: 'Show again' } : { status: 'open', detail: 'See whether the assessment is current, and recheck the receipt on demand.', action: 'Show me' };
    case 'rescue':
      if (!hasVerdict(s)) return needVerdict;
      if (s.recoverySearched) {
        const plan = s.plan;
        const detail = plan ? `“${plan.label}”${plan.from !== null && plan.to !== null ? ` moves the chance from ${pct(plan.from)} to ${pct(plan.to)}` : ''}. ${s.alternatives} options were tested.` : `${s.alternatives} options were tested. None meets your limits, so none is recommended.`;
        return { status: 'done', detail, action: 'Show' };
      }
      return { status: 'open', detail: 'Tests changes against your limits. Nothing is written to Jira.', action: 'Find options' };
    case 'twin':
      if (!hasVerdict(s)) return needVerdict;
      return visited ? { status: 'viewed', detail: 'Opened. Run the twin there; its result stays in its panel.', action: 'Show again' } : { status: 'open', detail: 'Stress-test the plan in the twin.', action: 'Show me' };
    case 'receipt':
      if (!hasVerdict(s)) return needVerdict;
      if (!s.resolverAvailable) return { status: 'unavailable', detail: 'Receipt recalculation needs the Forge resolver.', action: null };
      if (s.receipt === 'verified') return { status: 'done', detail: 'Verified: the server recalculated the forecast and every hash matched.', action: 'Show' };
      if (s.receipt === 'rejected') return { status: 'done', detail: 'Rejected: the receipt failed its check. The verdict treats this as insufficient evidence.', action: 'Show' };
      if (s.receipt === 'loading') return { status: 'open', detail: 'Recalculating now.', action: null };
      if (s.receipt === 'none') return { status: 'waiting', detail: 'No receipt exists for this result yet.', action: null };
      return { status: 'open', detail: 'One read-only call recalculates the forecast from the receipt.', action: 'Verify now' };
    case 'passport':
      if (!s.recoverySearched) return { status: 'waiting', detail: 'Needs the recovery search from step 3 first.', action: null };
      if (s.passportBuilt) return { status: 'done', detail: 'Built in memory. Verify it, or change a copy in the Integrity Lab.', action: 'Show' };
      return { status: 'open', detail: 'Builds the passport in this browser from results already on the page, plus one read-only audit read. Nothing is stored.', action: 'Build it' };
    case 'forensics':
      if (s.analysisState === null) return needVerdict;
      return visited ? { status: 'viewed', detail: 'Opened. Inspect any issue, duration source or hash.', action: 'Open again' } : { status: 'open', detail: 'Open the Evidence Inspector.', action: 'Open' };
  }
}

/** The ordered path. The first open step is marked "next". */
export function judgeSteps(input: JudgeSnapshot): JudgeStep[] {
  const s = effective(input);
  const steps = SPECS.map((spec) => ({ ...spec, ...assess(spec, s) }));
  const next = steps.find((step) => step.status === 'open');
  if (next) next.status = 'next';
  return steps;
}

export type Outcome = { id: string; label: string; value: string; basis: string; tone: 'positive' | 'warning' | 'critical' | 'neutral' };

const verdictTone = (v: Verdict): Outcome['tone'] => v === 'GO' ? 'positive' : v === 'AT RISK' ? 'warning' : v === 'NO-GO' ? 'critical' : 'neutral';

/** Measured outcomes. Only figures the page holds are listed; nothing is estimated here. */
export function judgeOutcomes(input: JudgeSnapshot): Outcome[] {
  const s = effective(input);
  const out: Outcome[] = [];
  const source = s.synthetic ? 'synthetic scenario' : 'live Jira data';
  if (s.verdict) out.push({ id: 'verdict', label: 'Verdict', value: s.verdict, basis: `Verdict rules against the limits you set, on ${source}.`, tone: verdictTone(s.verdict) });
  if (s.probability !== null) out.push({ id: 'chance', label: 'Chance of meeting the deadline', value: pct(s.probability), basis: `${s.runCount === null ? 'Simulated' : `${s.runCount.toLocaleString('en-US')} seeded`} Monte Carlo runs${s.target === null ? '' : `; required ${pct(s.target)}`}${s.deadline ? `; deadline ${s.deadline.slice(0, 10)}` : ''}.`, tone: s.target !== null && s.probability < s.target ? 'warning' : 'neutral' });
  if (s.p80Days !== null) out.push({ id: 'p80', label: 'P80 finish', value: `${s.p80Days.toFixed(1)} business days`, basis: `Median ${s.p50Days?.toFixed(1) ?? '—'}, P95 ${s.p95Days?.toFixed(1) ?? '—'}.`, tone: 'neutral' });
  if (s.issueCount !== null) out.push({ id: 'scope', label: 'Evidence analysed', value: `${s.issueCount} issues · ${s.linkCount ?? 0} blocking links`, basis: s.synthetic ? 'Made-up issues; no Jira data.' : 'Read from Jira with your permissions.', tone: 'neutral' });
  if (s.recoverySearched) out.push({ id: 'rescue', label: 'Recovery', value: s.plan ? s.plan.label : 'No plan meets the limits', basis: `${s.alternatives} options tested by the existing Release Rescue search.`, tone: s.plan ? 'positive' : 'warning' });
  if (s.receipt === 'verified' || s.receipt === 'rejected') out.push({ id: 'receipt', label: 'Receipt check', value: s.receipt === 'verified' ? 'Verified' : 'Rejected', basis: 'Server recalculation compared with the receipt.', tone: s.receipt === 'verified' ? 'positive' : 'critical' });
  if (s.secondsToVerdict !== null) out.push({ id: 'time', label: 'Time to verdict', value: `${s.secondsToVerdict.toFixed(1)} s`, basis: 'Measured in this browser from the click to the verdict.', tone: 'neutral' });
  return out;
}

export type Recommendation = { title: string; why: string; step: JudgeStepId | null };

/** The one next action, taken from the engines' own wording where they give one. */
export function nextRecommendation(input: JudgeSnapshot): Recommendation {
  const s = effective(input);
  if (!hasVerdict(s)) {
    if (s.analysisState && s.analysisState !== 'complete') return { title: s.improve[0] ?? 'Complete the evidence', why: s.reasons[0] ?? 'The analysis did not complete, so there is no verdict yet.', step: 'forensics' };
    return { title: s.mode === 'sandbox' ? 'Run the one-click verdict' : 'Choose a project and run the forecast', why: 'Every later step builds on the verdict.', step: 'verdict' };
  }
  if (s.verdict === 'INSUFFICIENT EVIDENCE') return { title: s.improve[0] ?? 'Improve the evidence', why: s.reasons[0] ?? 'The evidence does not support a verdict.', step: 'forensics' };
  if (!s.recoverySearched && s.verdict !== 'GO') return { title: 'Find recovery options', why: s.reasons[0] ?? `The current plan is ${s.verdict}.`, step: 'rescue' };
  if (s.plan && s.verdict !== 'GO') return { title: `Send “${s.plan.label}” for approval`, why: 'It is the plan that meets your limits. An approval is a record; it does not change Jira.', step: 'rescue' };
  if (s.receipt === 'unchecked') return { title: 'Verify the receipt', why: 'Shows that the numbers follow from the inputs.', step: 'receipt' };
  if (!s.passportBuilt && s.recoverySearched) return { title: 'Build the Decision Passport', why: 'Packages the decision and its evidence for an independent check.', step: 'passport' };
  return { title: s.improve[0] ?? 'Share the decision brief', why: s.cautions[0] ?? 'The verdict, receipt and passport are in place.', step: null };
}

export type CapabilityKind = 'verified' | 'experimental' | 'unavailable' | 'simulated';
export type Capability = { name: string; kind: CapabilityKind; basis: string };

/**
 * What each capability rests on. "Verified" means a recorded hosted read-only acceptance
 * (or, where stated, a local build gate). Nothing is upgraded by being shown here.
 */
export const CAPABILITIES: readonly Capability[] = [
  { name: 'Forecast and verdict (Monte Carlo, critical path)', kind: 'verified', basis: 'Hosted Production acceptance of 641382b, checks 3–4 (1,000 seeded runs).' },
  { name: 'Decision intelligence and War Room abstention', kind: 'verified', basis: 'Hosted Production acceptance, checks 5–6.' },
  { name: 'Predictive Decision Twin', kind: 'verified', basis: 'Hosted Production acceptance, check 7 (on synthetic data).' },
  { name: 'Decision Passport with ML-DSA-65 signature check', kind: 'verified', basis: 'Hosted Production acceptance, checks 11–15.' },
  { name: 'Release Evidence gate and tamper detection', kind: 'verified', basis: 'Hosted Production acceptance, checks 16–19.' },
  { name: 'Decision Immune System', kind: 'verified', basis: 'Hosted read-only acceptance, Development 4.27.0.' },
  { name: 'Continuous Assurance on-demand recheck', kind: 'verified', basis: 'Hosted read-only acceptance, Development 4.28.0 (one item partial).' },
  { name: 'Confluence read-only evidence binding', kind: 'verified', basis: 'Hosted Development 5.3.0, 5.4.0 and 5.12.0 read-only ENGS page binding (asUser).' },
  { name: 'Native Rovo agent & Studio Connected Apps MCP (11 read-only tools)', kind: 'verified', basis: 'Hosted Development 5.4.0 Studio MCP traces (11/11) and get-release-status parity (executionAuthorized: false).' },
  { name: 'Bounded Jira execution & rollback (TGEXEC-5 sandbox)', kind: 'verified', basis: 'Hosted Development 5.17.0 Window 1: 13/13 storage diagnostic, E1 executed, R1 rolled back, audit seq 21, 8 protected fixtures unchanged; OFF in 5.18.0 (N1–N6 and E2–R3 not run hosted).' },
  { name: 'Historical abstention gates (live Jira accuracy unverified)', kind: 'verified', basis: 'Hosted Development 5.11.0 UI abstention and 5.18.0 audit of all 27 authorized Jira projects (0/27 eligible: 0 dated releases, 0 fresh completions). Live MAE/Brier remain withheld; synthetic demo kept separate.' },
  { name: 'Lean 4 proofs (26 theorems) and Z3 checks', kind: 'verified', basis: 'Local build gate with kernel replay (5,455 formal states); not a hosted check.' },
  { name: 'Judge Experience (this guide)', kind: 'experimental', basis: 'Deployed in Development through 5.18.0; hosted read-only acceptance passed. A guide over the existing engines, not an engine.' },
  { name: 'Adaptive role lenses and multi-role governance advisory', kind: 'experimental', basis: 'Local targeted tests only; advisory, never authorizes.' },
  { name: 'Multi-role policy & approval writes', kind: 'experimental', basis: 'Local tests cover server-recorded roles, approvals and gated execution; no policy or multi-role approval write has run on the hosted site.' },
  { name: 'Background analysis jobs', kind: 'unavailable', basis: 'Off in every environment (Development benchmark 5.5.0 passed and returned OFF in 5.6.0).' },
  { name: 'Scheduled continuous monitoring', kind: 'unavailable', basis: 'Off in every environment (bounded Development 5.9.0–5.10.0 tick and 5.11.0 UI disable passed; rechecks run only on demand).' },
  { name: 'External OAuth MCP endpoint', kind: 'unavailable', basis: 'Blocked at Atlassian gateway error -32014 on dual Jira + Confluence install; distinct from working native Studio MCP.' },
  { name: 'Live GitHub provider evidence', kind: 'unavailable', basis: 'Egress is disabled; provider-verified evidence: none.' },
  { name: 'Zero-knowledge release proofs', kind: 'unavailable', basis: 'Isolated local prototype, not part of this app; not quantum-resistant.' },
  { name: 'Rovo agent status', kind: 'unavailable', basis: 'This page cannot see whether Rovo is on for your site (Free plans omit Rovo).' },
  { name: 'Enterprise Crisis Lab', kind: 'simulated', basis: '28 made-up issues; no Jira data.' },
  { name: 'Integrity and Tamper Lab changes', kind: 'simulated', basis: 'Changes a copy to show the check catching it.' },
];

export const KIND_LABEL: Record<CapabilityKind, string> = { verified: 'Verified', experimental: 'Experimental', unavailable: 'Unavailable', simulated: 'Simulated' };

/** mm:ss for the real elapsed time. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

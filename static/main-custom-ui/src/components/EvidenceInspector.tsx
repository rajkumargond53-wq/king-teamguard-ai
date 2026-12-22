import { useState } from 'react';
import type { ExecutiveDecision } from '../lib/executiveDecision';
import { evidenceLineage } from '../lib/lineage';
import { copyPlain } from '../lib/share';
import assurance from '../lib/formalAssurance.generated.json';
import { Dialog } from './Dialog';
import { EvidenceQuality } from './EvidenceQuality';
import { useFeedback } from './Feedback';
import { Icon } from './Icon';
import { PolicyTrace } from './PolicyCheck';
import { TemporalVerification } from './TemporalVerification';
import { DecisionPassportPanel } from './DecisionPassport';
import type { PassportState } from './usePassport';
import { SolverPanel } from './SolverPanel';
import type { SolverController } from './useSolverEvidence';
import { ReceiptVerification } from './ReceiptPanels';
import type { DecisionLabController } from './useDecisionLab';
import { IntelligenceStatements } from './IntelligencePanel';

const sources: Record<string, string> = { 'jira-original-estimate': 'Jira estimate', 'human-estimate': 'Your assumption', 'synthetic-scenario': 'Synthetic', missing: 'Missing' };

function FormalAssurance() {
  const checked = assurance.theorems.filter((item) => item.status === 'kernel-checked' && !item.summary.startsWith('Temporal model:'));
  return <section aria-labelledby="inspect-assurance">
    <h3 id="inspect-assurance">Formal Assurance</h3>
    <p>{checked.length} kernel-checked model theorems · Lean {assurance.toolchain.split(':v')[1]}</p>
    <details className="evidence-disclosure">
      <summary>Proof coverage and limits</summary>
      <ul className="plain-list">{checked.map((theorem) => <li key={theorem.id}>{theorem.summary}</li>)}</ul>
      <p className="panel-foot">{assurance.evidence.policyCases} policy and {assurance.evidence.approvalCases} approval-guard comparisons with the implementation. Forecast accuracy, Jira writes and receipt authenticity are outside the proofs.</p>
      <p className="panel-foot">The model assumes typed evidence and rules. KDPL parsing and conflict detection are tested against fixtures. Jira identity and permissions, evidence freshness, replay protection and storage transactions depend on runtime checks.</p>
      <p className="panel-foot">Model fingerprint <code title={assurance.digests.model}>{assurance.digests.model.slice(0, 16)}…</code></p>
    </details>
  </section>;
}

/** What stands behind the result on screen. It reads the page's state and sends nothing but the receipt check. */
export function EvidenceInspector({ lab, decision, scope, onClose, passport, solver }: { lab: DecisionLabController; decision: ExecutiveDecision | null; scope: string; onClose: () => void; passport?: PassportState; solver?: SolverController }) {
  const { visibleAnalysis: analysis, currentReceipt, currentReceiptJson } = lab; const { notify } = useFeedback();
  const [source, setSource] = useState('all'); const [words, setWords] = useState('');
  const copy = async (title: string, value: string) => notify(await copyPlain(value) === 'failed' ? { tone: 'warning', title: `${title} not copied`, detail: 'Clipboard access is unavailable here.' } : { tone: 'positive', title: `${title} copied` });
  const issues = analysis?.evidence.issues ?? [];
  const found = issues.filter((issue) => (source === 'all' || issue.durationSource === source) && `${issue.key} ${issue.summary}`.toLowerCase().includes(words.trim().toLowerCase()));
  const critical = new Set(analysis?.cpm?.state === 'computed' ? analysis.cpm.nodeTimings.filter((node) => node.critical).map((node) => node.issueKey) : []);
  return <Dialog title="Evidence Inspector" size="drawer" onClose={onClose}>
    <p className="section-overline">{scope || 'No project'}{lab.scenario ? ' · synthetic data' : ''}</p>
    {!analysis ? <p>No analysis exists for this selection, so there is no evidence to inspect.</p> : <>
      <section aria-labelledby="inspect-receipt"><h3 id="inspect-receipt">Receipt</h3>
        {currentReceipt ? <><button type="button" className="button button-small" disabled={!lab.live || lab.loading} onClick={() => lab.runReceiptVerification('current', currentReceiptJson)}>Verify and recompute</button><ReceiptVerification lab={lab} source="current" />{!lab.receiptVerifications.current && <p className="muted">This receipt has not been checked yet.</p>}</> : <p className="muted">No receipt exists for this result. Create one in the Trust Center.</p>}
        <p className="panel-foot">A verified receipt shows that the numbers follow from these inputs. It does not show that the forecast will come true.</p></section>
      <section aria-labelledby="inspect-ids"><h3 id="inspect-ids">Fingerprints</h3><dl className="inspect-ids">{evidenceLineage(lab).map((step) => <div key={step.title}><dt>{step.title}</dt><dd>{step.value ? <><code>{step.value}</code><button type="button" className="icon-button" aria-label={`Copy ${step.title}`} onClick={() => void copy(step.title, step.value!)}><Icon name="copy" size={15} /></button></> : <span className="lineage-missing">Not available</span>}</dd></div>)}</dl></section>
      {decision?.view?.policy && <section aria-labelledby="inspect-policy"><h3 id="inspect-policy">Policy check</h3><p>{decision.view.policy.summary.coverage} {decision.view.policy.summary.conflicts}</p><PolicyTrace policy={decision.view.policy} name="Policy rules" /><p className="panel-foot">Passing the policy is not an approval, and it says nothing about accuracy.</p></section>}
      <section aria-labelledby="inspect-issues"><h3 id="inspect-issues">Durations used</h3>
        <div className="filter-row"><label>Source<select value={source} onChange={(event) => setSource(event.target.value)}><option value="all">All sources</option>{[...new Set(issues.map((issue) => issue.durationSource))].map((item) => <option key={item} value={item}>{sources[item] ?? item}</option>)}</select></label><label>Find an issue<input type="search" value={words} onChange={(event) => setWords(event.target.value)} /></label></div>
        <p className="muted" role="status">{found.length} of {issues.length} issues</p>
        <div className="table-scroll inspect-table" role="group" aria-label="Durations used" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Issue</th><th scope="col">Best / likely / worst days</th><th scope="col">Source</th></tr></thead><tbody>{found.map((issue) => <tr key={issue.id}><th scope="row"><b>{issue.key}</b>{critical.has(issue.key) && <small className="cell-note">Critical path</small>}</th><td>{issue.durationDays ? `${issue.durationDays.optimisticDays} / ${issue.durationDays.mostLikelyDays} / ${issue.durationDays.pessimisticDays}` : '—'}</td><td>{sources[issue.durationSource] ?? issue.durationSource}</td></tr>)}</tbody></table></div></section>
      {decision && <><EvidenceQuality indicators={decision.indicators} headingId="inspect-quality" />
        <section aria-labelledby="inspect-limits"><h3 id="inspect-limits">Limits</h3><ul className="plain-list">{decision.limitations.map((item) => <li key={item}>{item}</li>)}</ul></section></>}
    </>}
    <FormalAssurance />
    <TemporalVerification live={lab.live} />
    {analysis?.intelligence && analysis.intelligence.state === 'complete' && <section aria-labelledby="inspect-intelligence" data-testid="inspect-intelligence"><h3 id="inspect-intelligence">Decision intelligence</h3><p>{analysis.intelligence.headline}</p><IntelligenceStatements result={analysis.intelligence} /><p className="panel-foot">Run digest <code title={analysis.intelligence.resultDigest}>{analysis.intelligence.resultDigest.slice(0, 16)}…</code> · algorithm {analysis.intelligence.algorithmVersion}. A Decision Passport can carry this run so that a verifier repeats it.</p></section>}
    {solver && <section aria-labelledby="inspect-solver"><h3 id="inspect-solver">Constraint solver (Z3)</h3><SolverPanel nested controller={solver} title="Solver evidence for this selection" /></section>}
    {passport && <section aria-labelledby="inspect-passport"><h3 id="inspect-passport">Decision Passport</h3><DecisionPassportPanel passport={passport} live={lab.live} /></section>}
  </Dialog>;
}

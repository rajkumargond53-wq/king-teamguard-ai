import { useState } from 'react';
import assurance from '../lib/formalAssurance.generated.json';
import { jiraApi } from '../lib/api';

const temporal = assurance.temporal;
const proofs = assurance.theorems.filter((item) => item.summary.startsWith('Temporal model:'));
const killed = temporal.mutations.filter((item) => item.killed);
const equivalent = temporal.mutations.filter((item) => item.equivalent);
const liveness = temporal.properties.filter((item) => item.kind === 'liveness' && item.withFairness);
const safety = temporal.properties.filter((item) => item.kind === 'safety');
const example = killed[0];

type Violation = { property: { id: string; code: string; name: string }; decisionId: string; atIndex: number; explanation: string };
type Missing = { decisionId: string; check: string; reason: string };
type Observed = { ledger: { valid: boolean; complete: boolean; issue: string | null; sequence: number }; temporal: { verdict: 'PASS' | 'VIOLATION' | 'NOT_VERIFIED'; eventsChecked: number; administrativeEvents?: number; decisions: unknown[]; violations: Violation[]; notVerified: Missing[] } | null };

/**
 * Four kinds of statement, kept apart on purpose: what Lean proved about a model, what bounded
 * search found in the real code, what the stored audit trail shows, and what nobody has proved.
 * The button below is the only part that reads live data. It reads the audit ledger and writes nothing.
 */
export function TemporalVerification({ live }: { live: boolean }) {
  const [observed, setObserved] = useState<Observed | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const run = async () => {
    setState('busy');
    const result = await jiraApi.verifyGovernanceTemporalTrace().catch(() => null);
    if (result?.ok) { setObserved(result.data); setState('idle'); } else { setObserved(null); setState('failed'); }
  };
  return <section aria-labelledby="inspect-temporal">
    <h3 id="inspect-temporal">Temporal Verification</h3>
    <p>Rules about order: who may approve, when, and what may follow what. Four kinds of evidence are shown separately.</p>

    <section aria-labelledby="temporal-proofs"><h4 id="temporal-proofs">1. Mathematical proofs</h4>
      <p>{proofs.length} kernel-checked theorems about a model of the decision lifecycle. They hold for every event sequence of that model, with no size bound.</p>
      <details className="evidence-disclosure"><summary>Theorems and the code they map to</summary>
        <ul className="plain-list">{proofs.map((item) => <li key={item.id}>{item.summary.replace('Temporal model: ', '')} <small className="cell-note">{item.correspondence.source}</small></li>)}</ul>
        <p className="panel-foot">The proofs are about the model. A comparison of {temporal.differential.traces} generated traces ({temporal.differential.legal} legal, {temporal.differential.illegal} illegal) found the model and the trace checker agree on every one. That is a test, not a proof of the TypeScript.</p>
      </details></section>

    <section aria-labelledby="temporal-bounded"><h4 id="temporal-bounded">2. Bounded verification</h4>
      <p>The real approval and plan services were driven through every action sequence up to depth {temporal.bounds.explorationDepth} and checked after each step. No counterexample was found.</p>
      <div className="table-scroll" role="group" aria-label="Explored state space" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Workflow</th><th scope="col">Depth</th><th scope="col">States</th><th scope="col">Transitions</th><th scope="col">Whole space covered</th></tr></thead>
        <tbody>{temporal.explorations.map((row) => <tr key={row.id}><th scope="row">{row.workflow}</th><td>{row.depth}</td><td>{row.states}</td><td>{row.transitions}</td><td>{row.fixpoint ? 'Yes, for these actions' : 'No, cut off at the depth'}</td></tr>)}</tbody></table></div>
      <p className="panel-foot">Actions: {temporal.bounds.actors.join(', ')} as actors, {temporal.bounds.clockReadings} clock readings, up to {Math.max(...temporal.explorations.map((row) => row.actions.length))} action kinds. Anything outside that set, or deeper, was not searched.</p>
      <p>{killed.length} of {temporal.mutations.length} deliberately broken copies of the services were caught{equivalent.length ? `; ${equivalent.length} is argued, not proved, to behave the same as the original` : ''}.</p>
      <p>{safety.length} safety and {liveness.length} liveness properties were checked on a finite abstraction. Liveness holds only under the stated fairness: time passes, expiry gets recorded, Jira answers and a started rollback finishes. Without them each liveness check fails with a looping counterexample.</p>
      {example?.counterexample && <details className="evidence-disclosure"><summary>Example counterexample, found in a broken copy</summary>
        <p>{example.description}</p><p>{example.explanation}</p>
        <pre className="code-block" tabIndex={0} aria-label="Machine-readable counterexample">{JSON.stringify(example.counterexample.detail, null, 2)}</pre>
        <p className="panel-foot">This came from a deliberately broken copy. The real code produced none.</p></details>}
    </section>

    <section aria-labelledby="temporal-observed"><h4 id="temporal-observed">3. Observed audit evidence</h4>
      <p>This checks the audit events actually stored for this site. It reads and writes nothing, and works for Jira administrators only.</p>
      <button type="button" className="button button-small" disabled={!live || state === 'busy'} onClick={() => void run()}>Check stored audit trace</button>
      {!live && <p className="muted">Available on a live site only.</p>}
      {state === 'failed' && <p role="alert">The check could not run. You may lack permission, or the ledger was unavailable.</p>}
      {observed && <div role="status">
        {!observed.temporal ? <p><b>NOT VERIFIED.</b> The audit hash chain did not verify{observed.ledger.issue ? `: ${observed.ledger.issue}` : ''}. No claim is made about order.</p> : <>
          {observed.temporal.verdict === 'PASS' && <p><b>PASS.</b> {observed.temporal.eventsChecked} events across {observed.temporal.decisions.length} decisions follow the lifecycle rules, and every rule that applies was decided.</p>}
          {observed.temporal.verdict === 'VIOLATION' && <><p><b>VIOLATION.</b> {observed.temporal.violations.length} violation(s) found.</p><ul className="plain-list">{observed.temporal.violations.map((item, index) => <li key={index}><b>{item.property.name}</b> in {item.decisionId}, event {item.atIndex + 1}. {item.explanation}</li>)}</ul></>}
          {observed.temporal.verdict === 'NOT_VERIFIED' && <p><b>NOT VERIFIED.</b> No rule was broken in {observed.temporal.eventsChecked} events across {observed.temporal.decisions.length} decisions, but some rules could not be decided from the ledger alone. This is not a pass.</p>}
          {!!observed.temporal.administrativeEvents && <p className="panel-foot">{observed.temporal.administrativeEvents} sandbox-authorization event(s) are not part of the approval lifecycle and were set aside.</p>}
          {observed.temporal.verdict !== 'PASS' && observed.temporal.notVerified.length > 0 && <ul className="plain-list">{[...new Set(observed.temporal.notVerified.map((item) => item.reason))].map((reason) => <li key={reason}>{reason} ({observed.temporal!.notVerified.filter((item) => item.reason === reason).length} decision(s))</li>)}</ul>}
        </>}
      </div>}
    </section>

    <section aria-labelledby="temporal-assumptions"><h4 id="temporal-assumptions">4. Runtime assumptions and limits</h4>
      <ul className="plain-list">
        <li>Timestamps, account identity and Jira answers are taken as given. The proofs cannot tell whether a clock or an identity was honest.</li>
        <li>A trace check covers the stored events. An audit trail cut short at its end cannot be seen without a trusted copy of the head.</li>
        <li>Plan proposals were seeded in the search, not driven from a full analysis receipt. The stored-trace check reads the saved record of each sandbox decision and uses its approval count and expiry only when the envelope matches the digest that every audit event carries. A record that is missing, from another tenant, edited, or inconsistent with the ledger keeps the answer NOT VERIFIED. Recovery plan approvals are kept in a separate record that this check does not read, so they stay NOT VERIFIED.</li>
        <li>Approval policy eligibility does not authorize execution. Passing these checks does not show that a forecast is right.</li>
      </ul></section>
  </section>;
}

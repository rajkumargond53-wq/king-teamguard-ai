import { useId, useState } from 'react';
import { SOLVER_LIMITS, SOLVER_STATEMENTS, MODEL_SEMANTICS } from '../../../../src/solver/spec';
import type { Findings, SolverEvidence, SolverInput } from '../../../../src/solver/spec';
import { copyPlain } from '../lib/share';
import { useFeedback } from './Feedback';
import type { SolverController } from './useSolverEvidence';

const COMMAND = 'node z3/dist/king-z3.mjs analyze solver-input.json --out solver-evidence.json';
const SHOWN = 6;
const stateWord = { PASS: 'Passed', FAIL: 'Failed', NOT_CHECKED: 'Not checked' } as const;
const trustWord = { rechecked: 'Witness re-checked', 'engine-confirmed': 'Production engine agrees', 'solver-only': 'Solver only', 'not-confirmed': 'Not confirmed', disagreement: 'Disagreement' } as const;
const statusWord: Record<string, string> = { SAT: 'Satisfiable', UNSAT: 'Unsatisfiable', UNKNOWN: 'Unknown', TIMEOUT: 'Timed out', UNSUPPORTED: 'Unsupported', ERROR: 'Error', NOT_ASKED: 'Not asked' };
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** The decisions a plan would have to change, from the solver's nearest witness. A hypothesis, never a plan. */
function changes(input: SolverInput, evidence: SolverEvidence, index: number, key: 'fixA' | 'fixB'): Array<{ fact: string; from: string; to: string }> {
  const model = evidence.details[`plan.${index}.${key}`]?.model; const facts = input.plans[index]?.facts ?? {}; if (!model) return [];
  const show = (value: unknown) => value === null || value === undefined ? 'unknown' : String(value);
  return Object.entries(model).flatMap(([fact, to]) => {
    const was = facts[fact]; const same = typeof was === 'boolean' ? String(was) === to : typeof was === 'number' && (() => { const [n, d = '1'] = to.split('/'); return Math.abs(Number(n) / Number(d) - was) < 1e-9; })();
    return same ? [] : [{ fact, from: show(was), to }];
  });
}

function FindingsView({ findings, input, evidence }: { findings: Findings; input: SolverInput; evidence: SolverEvidence }) {
  const { policy } = findings;
  return <div className="solver-findings">
    {policy && <section aria-label="Policy findings"><h4>Policy</h4>
      <ul className="plain-list">
        <li>Can every rule in force be met together? <b>{statusWord[policy.satisfiableTogether]}</b>{policy.satisfiableTogether === 'UNSAT' && policy.cores[0] && <> — these rules cannot all hold: {policy.cores[0].join(', ')}</>}</li>
        <li>Can any plan meet every eligibility rule? <b>{statusWord[policy.eligibilityFeasible]}</b></li>
        <li>Rules that can never be met where they apply: {policy.impossible.length ? policy.impossible.join(', ') : 'none found'}</li>
        <li>Rules that never apply: {policy.neverApplies.length ? policy.neverApplies.join(', ') : 'none found'}</li>
        <li>Pairs of rules that cannot be met together: {policy.pairs.length ? policy.pairs.map((pair) => pair.join(' + ')).join('; ') : 'none found'}{!policy.pairsComplete && ' (not every pair was asked)'}</li>
      </ul></section>}
    {findings.plans.length > 0 && <section aria-label="Plan findings"><h4>Plans</h4>
      <div className="table-scroll" role="group" aria-label="Plan findings" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Plan</th><th scope="col">Could some completion be eligible?</th><th scope="col">Does every completion break a rule?</th><th scope="col">Fix by decisions only</th><th scope="col">Fix with forecast change</th></tr></thead>
        <tbody>{findings.plans.map((plan) => <tr key={plan.id}><th scope="row">{plan.id}</th><td>{statusWord[plan.possible]}</td><td>{statusWord[plan.necessary]}</td><td>{statusWord[plan.fixDecisions]}</td><td>{statusWord[plan.fixForecast]}</td></tr>)}</tbody></table></div>
      {findings.plans.map((plan, index) => { const list = changes(input, evidence, index, 'fixA'); const forecast = list.length ? [] : changes(input, evidence, index, 'fixB');
        const shown = list.length ? list : forecast; if (!shown.length) return null;
        return <div key={plan.id} className="solver-counterexample"><p><b>Nearest change for {plan.id}</b> ({list.length ? 'decisions only; evidence and forecast held as observed' : 'needs a different forecast value, which no decision can promise'})</p>
          <ul className="plain-list">{shown.map((item) => <li key={item.fact}>{item.fact}: {item.from} → {item.to}</li>)}</ul>
          <p className="panel-foot">This is a hypothesis from the solver. Its consequences are unknown until the engine runs the changed plan. It authorizes nothing.</p></div>; })}
    </section>}
    {findings.schedule && <section aria-label="Dependency findings"><h4>Dependencies</h4><ul className="plain-list">
      <li>Can the issues be ordered so every blocker comes first? <b>{statusWord[findings.schedule.acyclic]}</b></li>
      <li>Shortest finish, in business days: best case {findings.schedule.makespan.optimistic ?? 'n/a'}, likely {findings.schedule.makespan.mostLikely ?? 'n/a'}, worst case {findings.schedule.makespan.pessimistic ?? 'n/a'}</li>
      {findings.schedule.deadline && <li>Within the deadline: best case {statusWord[findings.schedule.deadline.optimistic]}, likely {statusWord[findings.schedule.deadline.mostLikely]}, worst case {statusWord[findings.schedule.deadline.pessimistic]}</li>}</ul></section>}
    {findings.lifecycle.length > 0 && <section aria-label="Timeline findings"><h4>Decision timelines</h4><ul className="plain-list">{findings.lifecycle.map((item) => <li key={item.decisionId}>{item.decisionId.slice(0, 24)}: times obey the rules — {statusWord[item.consistent]}; can still be approved and started before expiry — {statusWord[item.window]}</li>)}</ul></section>}
  </div>;
}

/**
 * Z3 constraint intelligence. Z3 does not run here. This panel shows the questions that would be
 * asked, takes the solver's evidence file from a person, and checks it. Nothing leaves the page.
 */
export function SolverPanel({ controller, title = 'Constraint solver evidence', nested = false }: { controller: SolverController; title?: string; nested?: boolean }) {
  const id = useId(); const { notify } = useFeedback(); const { input, questions, imported, error, busy } = controller;
  const [pasted, setPasted] = useState(''); const [note, setNote] = useState('');
  const copyInput = async () => notify(await copyPlain(JSON.stringify(input, null, 2)) === 'failed' ? { tone: 'warning', title: 'Solver input not copied', detail: 'Clipboard access is unavailable here.' } : { tone: 'positive', title: 'Solver input copied', detail: 'Save it as solver-input.json and run the command shown.' });
  const choose = async (file: File | undefined) => {
    if (!file) return; setNote('');
    if (file.size > SOLVER_LIMITS.bytes) { setNote(`That file is ${file.size.toLocaleString()} bytes. The limit is ${SOLVER_LIMITS.bytes.toLocaleString()}.`); return; }
    await controller.importText(await file.text(), file.name);
  };
  return <section className="panel solver-panel" aria-labelledby={`${id}-title`} aria-busy={busy}>
    <div className="panel-heading"><div><div className="section-overline">Z3 SMT solver</div>{nested ? <h3 id={`${id}-title`}>{title}</h3> : <h2 id={`${id}-title`}>{title}</h2>}</div><span className="panel-tag">Runs outside Forge</span></div>
    <p className="panel-description">Z3 asks a different question from the policy evaluator: could any values at all satisfy these rules? It does not run in this page. You run it on your own computer, then bring its evidence file back here to be checked.</p>
    <p className="trust-note">{SOLVER_STATEMENTS.solverResult} {SOLVER_STATEMENTS.authorization} {SOLVER_STATEMENTS.mandatory}</p>
    {!input || !questions ? <p className="muted">{input ? 'Preparing the questions…' : 'Run a recovery search first. The solver needs plans and policies to ask about.'}</p> : <>
      <h3>Questions</h3>
      <p>{plural(questions.list.length, 'question')} would be asked{questions.unsupported ? `, ${questions.unsupported} of them unsupported and reported as such` : ''}. Their digest is <code title={questions.digest}>{questions.digest.slice(0, 16)}…</code>.</p>
      <details className="help"><summary>Show the first {Math.min(SHOWN, questions.list.length)} questions as SMT-LIB text</summary>
        {questions.list.slice(0, SHOWN).map((query) => <div key={query.id}><p><b>{query.title}</b>{query.unsupported ? ` (unsupported: ${query.unsupported})` : ''}</p><pre className="kdpl-canonical" tabIndex={0} aria-label={`SMT-LIB text of ${query.id}`}>{query.script}</pre></div>)}
        <p className="panel-foot">The full list is rebuilt from the input by the command line tool and by this page. The same input always gives the same text.</p></details>
      <details className="help"><summary>How the rules are read</summary><ul className="plain-list">{MODEL_SEMANTICS.map((line) => <li key={line}>{line}</li>)}</ul></details>
      <div className="receipt-actions"><button type="button" className="button" onClick={() => void copyInput()}>Copy solver input</button></div>
      <p>Run, in the repository: <code>{COMMAND}</code></p>
      <h3>Bring in the evidence</h3>
      <div className="integrity-controls"><label>Evidence file<input type="file" accept=".json,application/json" onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ''; }} /></label></div>
      <label className="receipt-input">Or paste its text<textarea value={pasted} rows={3} spellCheck={false} onChange={(event) => setPasted(event.target.value)} /></label>
      <div className="receipt-actions"><button type="button" className="button" disabled={busy || !pasted.trim()} onClick={() => { setNote(''); if (pasted.length > SOLVER_LIMITS.bytes) setNote('That text is too long.'); else void controller.importText(pasted, 'pasted text'); }}>{busy ? 'Checking…' : 'Check pasted evidence'}</button>
        {imported && <button type="button" className="button" onClick={controller.clear}>Clear</button>}</div>
      {(note || error) && <p role="alert" className="decision-error">{note || error}</p>}
    </>}
    {imported && input && <div className={`receipt-verification receipt-${imported.report.ok ? 'verified' : 'tampered'}`} role="status" aria-live="polite" data-testid="solver-result">
      <strong>{imported.report.ok ? 'The evidence holds up' : 'The evidence does not hold up'}</strong>
      <span>{imported.evidence.solver.name} {imported.evidence.solver.version} · {imported.name} · {plural(imported.evidence.encoding.queryCount, 'answer')}: {imported.report.statuses.SAT} satisfiable, {imported.report.statuses.UNSAT} unsatisfiable, {imported.report.statuses.UNKNOWN} unknown, {imported.report.statuses.TIMEOUT} timed out, {imported.report.statuses.UNSUPPORTED} unsupported, {imported.report.statuses.ERROR} errors.</span>
      <ul className="plain-list">{imported.report.items.map((item) => <li key={item.id}><b>{stateWord[item.state]}</b> · {item.label}. {item.detail}</li>)}</ul>
      {imported.report.ok && <FindingsView findings={imported.evidence.findings} input={input} evidence={imported.evidence} />}
      {imported.report.claims.length > 0 && <details className="help" open><summary>How far each claim can be trusted</summary><ul className="plain-list">{imported.report.claims.map((claim) => <li key={claim.id}><b>{trustWord[claim.trust]}</b> · {claim.claim} {claim.detail}</li>)}</ul></details>}
      <p className="panel-foot">{SOLVER_STATEMENTS.unsatTrust} Resources on the machine that ran Z3: {imported.evidence.resources.totalMs} ms, {imported.evidence.resources.cpuMs} ms of CPU, {imported.evidence.resources.peakRssMB} MB peak memory.</p>
    </div>}
  </section>;
}

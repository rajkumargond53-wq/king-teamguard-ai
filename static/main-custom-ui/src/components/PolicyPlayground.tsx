import { useMemo, useRef, type RefObject } from 'react';
import { VOCABULARY, KDPL_VERSION, unitOf, type Compiled, type Diagnostic } from '../../../../src/quant/kdpl';
import { describeCondition, FACTS, type Condition } from '../../../../src/quant/symbolic';
import { highlight, readPolicyFile, TEMPLATES, type DraftResult } from '../lib/playground';
import type { RecoveryView } from '../lib/recoveryView';
import { copyPlain, downloadText } from '../lib/share';
import { useFeedback } from './Feedback';
import { people, PlanCard, PolicyTrace } from './PolicyCheck';
import { Help } from './SubNav';
import type { PlaygroundController } from './usePlayground';
import { SolverPanel } from './SolverPanel';
import { useSolverEvidence, useSolverInput } from './useSolverEvidence';

const groups = [...new Set(TEMPLATES.map((item) => item.group))];
const results = [['SATISFIED', 'Met', 'SATISFIED'], ['VIOLATED', 'Not met', 'VIOLATED'], ['UNKNOWN', 'No evidence', 'UNKNOWN'], ['CONFLICT', 'Conflict', 'CONFLICT']] as const;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Coloured text below, a transparent text field above. Both come from one string. */
function Editor({ source, problems, onEdit, field }: { source: string; problems: Diagnostic[]; onEdit: (text: string) => void; field: RefObject<HTMLTextAreaElement> }) {
  const pieces = useMemo(() => highlight(source, problems), [source, problems]); const wrong = new Set(problems.map((item) => item.line));
  return <div className="kdpl-editor">
    <div className="kdpl-lines" aria-hidden="true">{source.split('\n').map((_, index) => <span key={index} className={wrong.has(index + 1) ? 'kdpl-bad-line' : undefined}>{index + 1}</span>)}</div>
    <div className="kdpl-text">
      <pre aria-hidden="true">{pieces.map((piece, index) => <span key={index} className={`kdpl-${piece.kind}${piece.wrong ? ' kdpl-wrong' : ''}`}>{piece.text}</span>)}{'\n'}</pre>
      <textarea ref={field} id="kdpl-source" wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" value={source} aria-invalid={problems.length > 0} aria-describedby="kdpl-state" onChange={(event) => onEdit(event.target.value)} />
    </div>
  </div>;
}

/** The structure the parser built: what belongs together, and in which order. */
function Tree({ of }: { of: Condition }) {
  if ('fact' in of) return <li>{describeCondition(of)}</li>;
  return <li><b>{of.op === 'all' ? 'All of these' : of.op === 'any' ? 'At least one of these' : 'Not this'}</b><ul>{(of.op === 'not' ? [of.of] : of.of).map((item, index) => <Tree key={index} of={item} />)}</ul></li>;
}

function Parsed({ compiled }: { compiled: Extract<Compiled, { ok: true }> }) {
  const { policy, canonical } = compiled;
  return <details className="help"><summary>Parsed policy</summary><div className="kdpl-parsed">
    <p>{policy.id} {policy.version}, {plural(policy.rules.length, 'rule')}, in the order of their priority.</p>
    {policy.rules.map((rule) => <section key={rule.id} aria-label={rule.title}><h4>{rule.title}</h4>
      <p className="muted"><code>{rule.id}</code> · {rule.stage === 'eligibility' ? 'decides whether a plan may be put forward' : 'asks for approvals'} · priority {rule.priority}</p>
      {rule.when && <><p>Applies when</p><ul className="kdpl-tree"><Tree of={rule.when} /></ul></>}
      <p>Requires</p><ul className="kdpl-tree"><Tree of={rule.require} /></ul>
      <p>Evidence that must exist: {rule.evidence.map((fact) => FACTS[fact].label).join(', ')}</p></section>)}
    <h4>Canonical text</h4><p>One spelling for one meaning. Comments, spacing and the order of the rules do not change it.</p>
    <pre className="kdpl-canonical" tabIndex={0} aria-label="Canonical text">{canonical}</pre>
  </div></details>;
}

function Results({ result }: { result: DraftResult }) {
  const { review, policy, withheldBefore, putForward } = result;
  // The solver is asked about this draft's rules and plans. Its evidence is kept in memory and dropped when the draft changes.
  const solver = useSolverEvidence(useSolverInput(review, null)); const { conflicts, undecided } = review.report;
  const title = (id: string) => review.policies.flatMap((item) => item.rules).find((rule) => rule.id === id)?.title ?? id;
  const shown = [withheldBefore, putForward].filter((item) => item !== null);
  return <section className="panel kdpl-results" aria-labelledby="kdpl-results-title">
    <div className="panel-heading"><div><div className="section-overline">Temporary evaluation</div><h2 id="kdpl-results-title">{result.passed} of {plural(result.tested, 'tested plan')} may be put forward under this draft</h2></div><span className="panel-tag">Not in force</span></div>
    <dl className="kdpl-counts" aria-label="Results of the rules in this draft, over all tested plans">{results.map(([key, label, code]) => <div key={key} data-result={key}><dt>{label}<small>{code}</small></dt><dd>{result.outcomes[key]}</dd></div>)}</dl>
    {review.problems.map((item, index) => <p key={index} className="decision-error" role="alert">{item.message}</p>)}
    {conflicts.length > 0 && <div className="decision-warning" role="status"><strong>{plural(conflicts.length, 'contradiction')} between rules</strong><ul className="plain-list">{conflicts.map((item, index) => <li key={index}>{item.explanation}<small className="cell-note">{item.ruleIds.map(title).join(' · ')}</small></li>)}</ul><p>TeamGuard does not choose a side. A plan to which these rules apply is withheld.</p></div>}
    {undecided.length > 0 && <p className="decision-warning" role="status">Some rules were too complex to compare with each other. Every plan was still checked against each rule.</p>}
    {shown.length > 0 && <div className="policy-plans">{shown.map((plan) => <PlanCard key={plan.id} plan={plan} />)}</div>}
    <ol className="kdpl-steps" aria-label="Three separate questions">
      <li><h3>Eligibility</h3><p>Does a plan pass every rule? {result.passed} of {result.tested} do. The built-in rules and the limits of your last search were applied as well.</p></li>
      <li><h3>Recommendation</h3><p>{putForward ? <>Release Rescue put forward “{putForward.label}”. This draft {putForward.eligible ? 'would not withhold it' : 'would withhold it'}.</> : 'Release Rescue put no plan forward.'} The draft changes no recommendation.</p></li>
      <li><h3>Authorization</h3><p>Not given. {putForward ? `${people(putForward.approvals)} other than the proposer would have to approve that plan.` : 'Every plan needs approval by a person.'} This page cannot approve or carry out anything.</p></li>
    </ol>
    <details className="help" open><summary>Every rule, plan by plan</summary><PolicyTrace key={result.policyDigest} policy={{ plans: result.plans, heldBack: withheldBefore, chosen: putForward }} name="Policy rules in the playground" /></details>
    <SolverPanel nested controller={solver} title="Ask the Z3 solver about this draft" />
    <dl className="decision-hashes"><dt>Policy SHA-256</dt><dd><code>{result.policyDigest}</code></dd><dt>Evaluation SHA-256</dt><dd><code>{review.digest}</code></dd></dl>
    <p className="panel-foot">Evaluated at {new Date(result.at).toLocaleTimeString()} with {policy.id} {policy.version}, on the facts of the last search.</p>
  </section>;
}

/** Write a policy, see what it means, and try it on real engine results. It changes nothing. */
export function PolicyPlayground({ playground, view, onOpenRescue }: { playground: PlaygroundController; view: RecoveryView | null; onOpenRescue: () => void }) {
  const { notify } = useFeedback(); const { source, compiled, result, previous } = playground;
  const field = useRef<HTMLTextAreaElement>(null); const file = useRef<HTMLInputElement>(null);
  const problems = compiled?.diagnostics ?? []; const active = view?.policy ?? null;
  const show = (item: Diagnostic) => { field.current?.focus(); field.current?.setSelectionRange(item.start, item.end); };
  const copy = async () => notify(await copyPlain(source) === 'failed' ? { tone: 'warning', title: 'Policy not copied', detail: 'Clipboard access is unavailable here. Select the text instead.' } : { tone: 'positive', title: 'Policy copied' });
  const save = () => { const checked = playground.validate(); if (!checked.ok) return notify({ tone: 'warning', title: 'Policy not exported', detail: 'Only a valid policy can be exported. Fix the problems below first.' }); downloadText(source, `${checked.policy.id}.kdpl`, 'text/plain'); notify({ tone: 'positive', title: 'Policy exported', detail: 'The file is on this device. Nothing was sent.' }); };
  const load = async (chosen: File | undefined) => {
    if (!chosen) return; const read = await readPolicyFile(chosen);
    if (!read.ok) return notify({ tone: 'warning', title: 'File not imported', detail: `${read.reason} The editor keeps its text.` });
    playground.replace(read.source); notify({ tone: 'positive', title: 'Policy imported', detail: 'It is a draft. Evaluate it to see its effect.' });
  };
  return <div className="kdpl">
    <section className="panel" aria-labelledby="kdpl-title">
      <div className="panel-heading"><div><div className="section-overline">KDPL {KDPL_VERSION}</div><h2 id="kdpl-title">Policy Playground</h2></div><span className="panel-tag">Draft, not in force</span></div>
      <p className="panel-description">Write a decision policy and try it on the plans of your last search. The draft stays in this tab until you close it. It is not saved, and it changes no recommendation.</p>
      <div className="kdpl-bar">
        <label>Template<select value={playground.template} onChange={(event) => playground.choose(event.target.value)}>{groups.map((group) => <optgroup key={group} label={group}>{TEMPLATES.filter((item) => item.group === group).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>)}</select></label>
        <div className="kdpl-tools">
          {previous !== null && <button type="button" className="button" onClick={playground.undo}>Undo replacement</button>}
          <button type="button" className="button" onClick={playground.reset}>Reset example</button>
          <button type="button" className="button" onClick={() => void copy()}>Copy</button>
          <button type="button" className="button" onClick={() => file.current?.click()}>Import</button>
          <button type="button" className="button" onClick={save}>Export</button>
          <input ref={file} type="file" accept=".kdpl" hidden aria-label="Policy file" onChange={(event) => { const [chosen] = event.target.files ?? []; void load(chosen); event.target.value = ''; }} />
        </div>
      </div>
      <label className="kdpl-label" htmlFor="kdpl-source">Policy text</label>
      <Editor source={source} problems={problems} onEdit={playground.edit} field={field} />
      <div className="kdpl-run">
        <button type="button" className="button" onClick={playground.validate}>Validate</button>
        <button type="button" className="button button-primary" disabled={!active} aria-describedby={active ? undefined : 'kdpl-needs'} onClick={() => void playground.evaluate()}>Evaluate</button>
        <p id="kdpl-state" role="status" className={compiled ? compiled.ok ? 'kdpl-valid' : 'kdpl-invalid' : 'muted'}>{!compiled ? 'Not checked yet.' : compiled.ok ? `Valid. ${plural(compiled.policy.rules.length, 'rule')} read.` : `Not valid. ${plural(problems.length, 'problem')} found, and nothing was evaluated.`}</p>
      </div>
      {!active && <p id="kdpl-needs" className="decision-warning">There are no tested plans yet. You can validate now. To evaluate, find recovery options first. <button type="button" className="text-button" onClick={onOpenRescue}>Open Release Rescue</button></p>}
      {problems.length > 0 && <ol className="kdpl-problems" aria-label="Problems in the policy text">{problems.map((item, index) => <li key={index}><button type="button" className="text-button" onClick={() => show(item)}>Line {item.line}, column {item.column}</button> <span>{item.message}</span> <code>{item.code}</code></li>)}</ol>}
      {compiled?.ok && <Parsed compiled={compiled} />}
      <details className="help"><summary>Language reference</summary><div className="kdpl-reference">
        <p>A “rule” decides whether a plan may be put forward. An “approval” asks for more approvals. Each has a title, an optional “priority” and “when”, then “require” and “otherwise”. Join conditions with “and”, “or”, “not” and brackets. “and” binds more tightly than “or”.</p>
        <div className="table-scroll" role="group" aria-label="Facts of the language" tabIndex={0}><table className="data-table"><thead><tr><th scope="col">Fact</th><th scope="col">Meaning</th><th scope="col">Written as</th></tr></thead><tbody>{Object.entries(VOCABULARY).map(([name, fact]) => { const unit = unitOf(fact); return <tr key={name}><th scope="row"><code>{name}</code></th><td>{FACTS[fact].label}</td><td>{unit === 'flag' ? 'is yes, is no' : unit === '%' ? '>= 80%' : unit ? `<= 4 ${unit}` : '<= 3'}</td></tr>; })}</tbody></table></div>
      </div></details>
      <Help label="What can a policy do, and what can it not do?"><p>A policy can add requirements. It has no word that switches off a built-in rule, approves a plan or carries one out. Built-in rules always apply, and a limit looser than theirs is refused.</p><p>Each fact that a requirement names must be known. A missing fact gives “No evidence”, which never counts as a pass.</p></Help>
      {active && <p className="panel-foot">In force now: {active.review.policies.map((item) => `${item.id} ${item.version}`).join(' and ')}. An organization policy cannot be activated here.</p>}
    </section>
    {result && <Results result={result} />}
  </div>;
}

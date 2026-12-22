import { deadlineMove, percent, signed } from '../lib/recoveryView';
import { useFeedback } from './Feedback';
import { Icon } from './Icon';
import { OutcomeComparison } from './OutcomeComparison';
import { Help } from './SubNav';
import type { DecisionLabController } from './useDecisionLab';
import { WHAT_IF_LIMIT, type Lever, type LeverKind, type WhatIfController } from './useWhatIf';

const names: Record<LeverKind, string> = { 'reduce-duration': 'Shorten a task', 'unblock-dependency': 'Remove a blocking link', 'adjust-deadline': 'Move the deadline', 'defer-scope': 'Defer an issue' };

export function WhatIf({ lab, whatIf }: { lab: DecisionLabController; whatIf: WhatIfController }) {
  const { ready, levers, result, status, error, add, change, remove, clear, send, automatic } = whatIf;
  const { confirm } = useFeedback();
  if (!ready) return <section className="panel onboarding" aria-labelledby="what-if-empty"><h2 id="what-if-empty">Run an analysis first</h2>
    <p>{lab.visibleAnalysis ? `The current evidence state is “${lab.visibleAnalysis.state.replaceAll('-', ' ')}”. What-if needs a complete analysis.` : 'What-if compares your changes with a complete analysis of the current selection.'}</p>
    <button type="button" className="button button-primary" disabled={!lab.live || !lab.projectKeys.length || lab.loading} onClick={() => void lab.run()}>{lab.loading ? 'Calculating…' : 'Run analysis'}</button>
    {lab.error && <p className="decision-error" role="alert">{lab.error}</p>}
  </section>;

  const issues = ready.evidence.issues; const links = ready.evidence.dependencies;
  const timings = ready.cpm?.state === 'computed' ? ready.cpm.nodeTimings : [];
  const duration = (key: string) => issues.find((issue) => issue.key === key)?.durationDays?.mostLikelyDays ?? 0;
  // Start from critical work: it is the only work that can move the finish in CPM.
  const critical = new Set(timings.filter((node) => node.critical).map((node) => node.issueKey));
  const longest = [...issues].sort((a, b) => Number(critical.has(b.key)) - Number(critical.has(a.key)) || duration(b.key) - duration(a.key))[0];
  const bindingLink = links.find((edge) => critical.has(edge.predecessor) && critical.has(edge.successor) && duration(edge.predecessor) > 0) ?? links[0];
  const hasSuccessor = new Set(links.map((edge) => edge.predecessor));
  const deferrable = issues.find((issue) => !hasSuccessor.has(issue.key)) ?? issues[0];
  const start: Record<LeverKind, (() => void) | null> = {
    'reduce-duration': longest && duration(longest.key) > 0 ? () => add('reduce-duration', longest.key, Math.min(1, duration(longest.key))) : null,
    'unblock-dependency': bindingLink ? () => add('unblock-dependency', `${bindingLink.predecessor}>${bindingLink.successor}`, 0) : null,
    'adjust-deadline': ready.evidence.deadline ? () => add('adjust-deadline', '', 5) : null,
    'defer-scope': issues.length > 1 ? () => add('defer-scope', deferrable.key, 0) : null,
  };
  const clearAll = async () => { if (await confirm({ title: 'Remove all changes?', body: `This removes ${levers.length} what-if ${levers.length === 1 ? 'change' : 'changes'}. The analysis stays.`, confirmLabel: 'Remove all' })) clear(); };

  return <section className="panel" aria-labelledby="what-if-title">
    <div className="panel-heading"><div><div className="section-overline">What-if simulator</div><h2 id="what-if-title">Change the plan and compare the result</h2></div><span className="panel-tag">{levers.length} of {WHAT_IF_LIMIT} changes</span></div>
    <p className="panel-description">Each change runs on its own against the same 1,000 seeded runs. With two or more, the whole set also runs as one plan, because separate effects do not add up. Nothing is written to Jira.</p>
    <div className="lever-add" role="group" aria-label="Add a change">{(Object.keys(names) as LeverKind[]).map((kind) => <button key={kind} type="button" className="button" disabled={!start[kind] || levers.length >= WHAT_IF_LIMIT} title={kind === 'adjust-deadline' && !start[kind] ? 'Set a deadline in the schedule model first.' : undefined} onClick={() => start[kind]?.()}>{names[kind]}</button>)}</div>
    {!ready.evidence.deadline && <p className="panel-foot">No deadline is set, so changes are compared by finish time.</p>}
    <p className="lever-status" role="status">{status === 'running' ? 'Simulating…' : status === 'waiting' ? 'Waiting for you to finish editing…' : result ? `Up to date. Snapshot ${new Date(result.capturedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, seed ${result.seed}.` : levers.length ? automatic ? '' : 'Select “Run simulation” to calculate these changes.' : 'Add a change to begin.'}</p>
    {levers.length > 0 && <div className="receipt-actions">{!automatic && <button type="button" className="button button-primary" disabled={status === 'running'} onClick={() => void send()}>Run simulation</button>}<button type="button" className="button" onClick={() => void clearAll()}>Remove all changes</button></div>}
    {error && <p className="decision-error" role="alert">{error}</p>}
    {result?.baselineMoved && <p className="decision-warning" role="status">Jira changed since the analysis was run. These results use the newer snapshot. Run the analysis again to update the rest of the page.</p>}
    {result?.together && <section className="lever-together" aria-labelledby="together-title"><h3 id="together-title">All {levers.length} changes together</h3>
      {'refused' in result.together ? <p className="decision-warning">These changes cannot be simulated together. {result.together.refused}</p>
        : <><p className="together-headline"><strong>{result.together.probabilityPoints === null ? `${signed(result.together.p80Change)} days at P80` : `${percent(result.together.outcome.deadlineProbability)} (${signed(result.together.probabilityPoints)} points)`}</strong></p>
          {deadlineMove(result.together.intervention) > 0 && <p className="panel-description">This includes a later date. Against the original date the chance is {percent(result.together.originalDeadlineProbability ?? null)}.</p>}
          <OutcomeComparison baseline={result.baseline.outcome} changed={result.together.outcome} changedLabel="With all changes" /></>}
    </section>}
    <ul className="lever-list">{levers.map((lever) => {
      const outcome = result?.byLever[lever.id];
      return <li key={lever.id} className="lever"><fieldset><legend>{names[lever.kind]}</legend>
        <LeverInputs lever={lever} issues={issues} links={links} duration={duration} onChange={(update) => change(lever.id, update)} />
        <button type="button" className="icon-button lever-remove" aria-label={`Remove change: ${names[lever.kind]} ${lever.target.replace('>', ' to ')}`.trim()} onClick={() => remove(lever.id)}><Icon name="close" size={16} /></button></fieldset>
        {!outcome ? <p className="muted lever-result">{status === 'idle' ? 'Not calculated' : 'Calculating…'}</p>
          : 'refused' in outcome ? <p className="decision-warning lever-result">Not evaluated. {outcome.refused}</p>
          : <div className="lever-result"><p className="lever-headline"><strong>{outcome.probabilityPoints === null ? `${signed(outcome.p80Change)} days at P80` : `${percent(outcome.outcome.deadlineProbability)} (${signed(outcome.probabilityPoints)} points)`}</strong><span>{outcome.tradeOff}</span></p>
            <OutcomeComparison baseline={result!.baseline.outcome} changed={outcome.outcome} changedLabel="With this change" /></div>}
      </li>;
    })}</ul>
    <Help label="What can I test?"><p>Shorter tasks, removed blocking links, a later deadline and deferred issues. An issue that blocks other work cannot be deferred alone.</p><p>Edits are grouped, and results for older inputs are discarded. Every plan is a proposal that needs human approval.</p></Help>
  </section>;
}

function LeverInputs({ lever, issues, links, duration, onChange }: { lever: Lever; issues: Array<{ key: string; summary: string }>; links: Array<{ predecessor: string; successor: string }>; duration: (key: string) => number; onChange: (update: Partial<Lever>) => void }) {
  const issueSelect = <label>Issue<select value={lever.target} onChange={(event) => onChange({ target: event.target.value, days: lever.kind === 'reduce-duration' ? Math.min(lever.days, duration(event.target.value)) : 0 })}>{issues.filter((issue) => lever.kind !== 'reduce-duration' || duration(issue.key) > 0).map((issue) => <option key={issue.key} value={issue.key}>{issue.key} · {issue.summary}</option>)}</select></label>;
  if (lever.kind === 'defer-scope') return issueSelect;
  if (lever.kind === 'unblock-dependency') return <label>Link<select value={lever.target} onChange={(event) => onChange({ target: event.target.value })}>{links.map(({ predecessor, successor }) => <option key={`${predecessor}>${successor}`} value={`${predecessor}>${successor}`}>{predecessor} blocks {successor}</option>)}</select></label>;
  const deadline = lever.kind === 'adjust-deadline';
  // A short task still needs a usable step, so the smallest range is its own duration.
  const maximum = deadline ? 60 : Math.min(30, duration(lever.target)); const step = deadline ? 1 : Math.min(0.25, maximum);
  return <>{!deadline && issueSelect}<label>{deadline ? 'Later by' : 'Shorter by'} <output>{lever.days} {lever.days === 1 ? 'day' : 'days'}</output><input type="range" min={deadline ? 1 : step} max={maximum} step={step} value={lever.days} aria-valuetext={`${lever.days} business days`} onChange={(event) => onChange({ days: Number(event.target.value) })} /></label></>;
}

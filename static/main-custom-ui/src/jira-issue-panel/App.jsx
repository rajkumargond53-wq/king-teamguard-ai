import React, { useEffect, useRef, useState } from 'react';
import { events, invoke, router } from '@forge/bridge';
import './issue-intelligence.css';
import GraphPilot from './GraphPilot';

const days = (value) => typeof value === 'number' ? `${Number(value.toFixed(3))} business days` : 'Unavailable';
const estimateSource = { 'jira-original-estimate': 'Jira original estimate', missing: 'Missing estimate' };

function IssueIntelligence({ result }) {
  if (!result || result.state === 'unavailable') return <p role="status">{result?.message ?? 'Issue intelligence is unavailable.'}</p>;
  const { schedule, evidenceConfidence: confidence, sensitivity } = result;
  const direction = result.directLinks.map(({ predecessor, successor }) => `${predecessor} blocks ${successor}`);
  return <div aria-live="polite">
    <h3>{result.issueKey}</h3>
    <p>Jira evidence read at <time dateTime={result.evidence.capturedAt}>{result.evidence.capturedAt}</time>.</p>
    {result.state !== 'complete' && <p role="status">The evidence is incomplete. Schedule conclusions are unavailable.</p>}
    <dl>
      <dt>Critical path</dt><dd>{schedule ? schedule.critical ? 'Critical work' : `Noncritical · ${days(schedule.slackDays)} of slack` : 'Unavailable'}</dd>
      <dt>Dependency impact</dt><dd>{result.blastRadius ? `${result.blastRadius.upstream} upstream, ${result.blastRadius.downstream} downstream` : 'Unavailable'}</dd>
      <dt>Schedule sensitivity</dt><dd>{sensitivity.state === 'evaluated' ? `Modeled change to typical finish: ${days(sensitivity.impact.p50Days)}` : 'This issue was not evaluated.'}</dd>
      <dt>Evidence quality</dt><dd>{estimateSource[confidence.estimateSource] ?? 'Estimate unavailable'} · {confidence.projectMissingEstimates} project estimates missing</dd>
    </dl>
    {direction.length > 0 && <details><summary>Direct blocking links</summary><ul>{direction.map(link => <li key={link}>{link}</li>)}</ul>{result.omittedLinks > 0 && <p>{result.omittedLinks} additional links are available in Decision Lab.</p>}</details>}
    <details><summary>Recovery alternatives and policy</summary>
      {result.alternatives.length ? <ul>{result.alternatives.map((option, index) => <li key={index}><strong>{option.summary}</strong><p>P80: {days(option.p80Days)}. {option.policyCheck} {option.approval}. {option.warning}</p></li>)}</ul> : <p>No tested alternative for this issue was available to display.</p>}
    </details>
    <p>{result.limitations.join(' ')}</p>
    <p>{result.evidence.additionalContext.reason}</p>
  </div>;
}

function App() {
  const [view, setView] = useState({ state: 'loading', labels: [] });
  const [analysis, setAnalysis] = useState(null);
  const [navigationError, setNavigationError] = useState(false);
  const analysisGeneration = useRef(0);
  const loadIntelligence = async () => {
    const request = ++analysisGeneration.current;
    setAnalysis({ state: 'loading' });
    try {
      const result = await invoke('readIssueIntelligence');
      if (request === analysisGeneration.current) setAnalysis(result ?? { state: 'unavailable' });
    } catch {
      if (request === analysisGeneration.current) setAnalysis({ state: 'unavailable' });
    }
  };

  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = async () => {
      if (!active) return;
      const request = ++generation;
      analysisGeneration.current++;
      setAnalysis(null);
      setNavigationError(false);
      setView({ state: 'loading', labels: [] });
      try {
        const labels = await invoke('fetchLabels');
        if (active && request === generation) setView({ state: 'ready', labels });
      } catch {
        if (active && request === generation) setView({ state: 'unavailable', labels: [] });
      }
    };
    const subscription = events.on('JIRA_ISSUE_CHANGED', refresh);
    subscription.catch(() => {
      if (!active) return;
      generation++;
      analysisGeneration.current++;
      setAnalysis(null);
      setView({ state: 'unavailable', labels: [] });
    });
    void refresh();
    return () => {
      active = false;
      analysisGeneration.current++;
      void subscription.then(control => control.unsubscribe()).catch(() => {});
    };
  }, []);

  const openDecisionLab = async () => {
    try {
      await router.navigate({ target: 'module', moduleKey: 'teamguard-global-dashboard' });
    } catch {
      setNavigationError(true);
    }
  };
  return <section className="issue-intelligence" aria-label="TeamGuard release impact">
    <h2>TeamGuard release impact</h2>
    {view.state === 'loading' ? <p role="status">Loading issue labels…</p>
      : view.state === 'unavailable' ? <p role="status">Issue labels are unavailable.</p>
        : view.labels.length ? <p>Issue labels: {view.labels.map(label => <span key={label}> {label} </span>)}</p> : <p>No issue labels.</p>}
    <div className="issue-intelligence-actions">
      <button type="button" disabled={analysis?.state === 'loading'} onClick={loadIntelligence}>Analyze release impact</button>
      <button type="button" onClick={openDecisionLab}>Open TeamGuard AI</button>
    </div>
    {view.state === 'ready' && <GraphPilot />}
    {navigationError && <p role="status">Open TeamGuard AI from Jira's Apps menu for full decision evidence.</p>}
    {analysis?.state === 'loading' ? <p role="status">Analyzing authorized Jira evidence…</p> : analysis && <IssueIntelligence result={analysis} />}
  </section>;
}

export default App;

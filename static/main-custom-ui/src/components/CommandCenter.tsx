import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { buildExecutiveBrief, type ExecutiveBrief } from '../lib/executive';
import { summarizeIssues } from '../lib/metrics';
import { percent, signed } from '../lib/recoveryView';
import { scoreIssue } from '../lib/risk';
import type { WorkspaceId } from '../lib/workspaces';
import type { ApiFailure, DataSource, IssuePage, JiraIssue } from '../types';
import { DependencyGraph } from './DependencyGraph';
import { ForecastComparison } from './ForecastComparison';
import { Icon } from './Icon';
import { OutcomeComparison } from './OutcomeComparison';
import { PercentileChart } from './PercentileChart';
import { Term } from './Term';
import { VerdictStrip } from './ExecutiveVerdict';
import type { ExecutiveDecision } from '../lib/executiveDecision';
import type { DecisionLabController } from './useDecisionLab';

export type AppState = 'loading' | 'ready' | 'empty' | 'error';

type CommandCenterProps = {
  state: AppState;
  failure: ApiFailure | null;
  source: DataSource;
  live: boolean;
  projectKeys: string[];
  /** Whether Jira returned any project this account can browse. */
  hasProjects: boolean;
  issuePage: IssuePage | null;
  lab: DecisionLabController;
  onSelectIssue: (issue: JiraIssue) => void;
  onChooseProjects: () => void;
  onNavigate: (id: WorkspaceId, view?: string) => void;
  targetProbability: number | null;
  decision?: ExecutiveDecision | null;
  onOpenDecision?: () => void;
  onInspect?: () => void;
  /** Fold the project detail away. Nothing is removed, and warnings stay on the page. */
  executive?: boolean;
  onOpenScenario: (() => void) | null;
  onCrisis?: (() => void) | null;
  onJudge?: (() => void) | null;
  onPreviousPage: () => void;
  onNextPage: () => void;
};

const CRITICAL_TASK_LIMIT = 6;

export function CommandCenter(props: CommandCenterProps) {
  const { state, failure, source, live, projectKeys, issuePage, lab, onSelectIssue, onChooseProjects, onNavigate } = props;
  const issues = issuePage?.issues ?? [];
  const metrics = useMemo(() => summarizeIssues(issues), [issuePage]);
  const risks = useMemo(() => issues.map((issue) => ({ issue, assessment: scoreIssue(issue) })).sort((a, b) => b.assessment.score - a.assessment.score), [issuePage]);
  const team = useMemo(() => Object.entries(metrics.byPerson).sort((a, b) => b[1] - a[1]), [metrics]);
  const brief = buildExecutiveBrief({ projectKeys, issuePage, analysis: lab.visibleAnalysis, targetProbability: props.targetProbability });

  // Project discovery is still running and nothing is selected yet: say so, and draw no
  // conclusion about the site until Jira has answered (Staging defect S1).
  if (state === 'loading' && !projectKeys.length && !failure) return <div className="loading-strip" role="status"><span className="spinner" /> Finding the Jira projects your account can browse…</div>;

  // A fresh site gets guidance in place of a page of empty panels.
  if ((state === 'empty' || (state === 'ready' && !projectKeys.length)) && !failure && (issuePage?.pageIndex ?? 0) === 0) return <Onboarding reason={projectKeys.length ? 'no-issues' : props.hasProjects ? 'no-selection' : 'no-projects'} onChooseProjects={onChooseProjects} onOpenScenario={props.onOpenScenario} onCrisis={props.onCrisis} onJudge={props.onJudge} />;

  const recovery = props.decision?.view ?? null; const plan = recovery?.plan ?? null; const waiting = lab.loading && !brief.forecast;
  const today = recovery?.baseline.outcome.deadlineProbability ?? null; const after = plan?.outcome.deadlineProbability ?? null;
  const remaining = lab.visibleAnalysis?.remaining; const left = remaining?.completionDays ?? null;

  const act = () => {
    const { target } = brief.nextAction;
    if (target === 'projects') onChooseProjects();
    else if (target === 'analyze') void lab.run();
    else if (target) onNavigate(target, brief.nextAction.view);
  };

  return <>
    {state === 'loading' && <div className="loading-strip" role="status"><span className="spinner" /> Connecting to Jira as your account…</div>}

    <section className="metrics-grid kpi-grid" aria-label="Release forecast indicators" aria-busy={lab.loading}>
      <MetricCard loading={waiting} label="Deadline probability" value={brief.forecast?.deadlineProbability == null ? '—' : `${(brief.forecast.deadlineProbability * 100).toFixed(1)}%`} detail={brief.forecast ? brief.forecast.deadline ? `By ${brief.forecast.deadline.slice(0, 10)} UTC` : 'Set a deadline in the Decision Lab' : 'Needs a complete analysis'} />
      <MetricCard loading={waiting} label="With the best plan" value={after !== null ? percent(after) : plan ? `${plan.outcome.p80Days.toFixed(1)}d` : '—'} detail={after !== null && today !== null ? `${signed((after - today) * 100)} points, if it is approved` : plan ? 'P80 finish, if it is approved' : !recovery ? 'Not searched yet' : recovery.decision.title} />
      <MetricCard loading={waiting} label="Total schedule" value={brief.forecast ? `${brief.forecast.p80Days.toFixed(1)}d` : '—'} detail={brief.forecast ? <><Term name="P80" definition="80% of the simulated runs finish within this many business days. It is a model result, not a promise.">P80</Term>, as if nothing had started</> : 'Needs a complete analysis'} />
      <MetricCard loading={waiting} label="Remaining work" value={left ? `${left.p80Days.toFixed(1)}d` : '—'} detail={left ? 'P80, open work only' : remaining?.reason ? 'Withheld. See the forecast below' : 'Needs a complete analysis'} />
      <MetricCard label="Evidence gaps" value={brief.evidence.capturedAt ? brief.evidence.missingEstimates : '—'} detail={brief.evidence.capturedAt ? 'Issues without a duration' : 'No analysis yet'} tone={brief.evidence.missingEstimates ? 'warning' : undefined} />
    </section>

    {props.onOpenDecision && <VerdictStrip decision={props.decision ?? null} onOpen={props.onOpenDecision}
      answers={{ nextAction: brief.nextAction, loading: lab.loading, error: lab.error, synthetic: Boolean(lab.scenario) || source === 'scenario', onNavigate }} />}

    <div className="executive-grid">
      <section className={`panel brief-panel brief-${brief.health.tone}`} aria-labelledby="brief-title">
        <div className="brief-health"><span className="section-overline">Project health</span><h2 id="brief-title">{brief.health.label}</h2><small>{brief.health.basis}</small></div>
        <div className="brief-copy"><span className="section-overline">Executive summary</span>{brief.summary.map((sentence) => <p key={sentence}>{sentence}</p>)}</div>
        <EvidenceStrip evidence={brief.evidence} />{props.onInspect && lab.visibleAnalysis && <button type="button" className="button button-small inspect-button" onClick={props.onInspect}><Icon name="inspect" size={15} />Inspect evidence</button>}
      </section>

      <section className="panel action-panel" aria-labelledby="action-title">
        <div><span className="section-overline">Recommended next action</span><h2 id="action-title">{brief.nextAction.title}</h2><p>{brief.nextAction.detail}</p></div>
        {lab.error && <p className="decision-error" role="alert">{lab.error}</p>}
        <div className="action-foot">
          {plan && <p className="action-gate">{props.decision!.approval}{plan.tradeOff ? ` ${plan.tradeOff}` : ''}</p>}
          {brief.nextAction.cta && <button type="button" className="button button-primary" disabled={brief.nextAction.target === 'analyze' && (!live || lab.loading || state === 'loading')} onClick={act}>{lab.loading ? lab.scenario ? 'Analyzing scenario…' : 'Analyzing Jira…' : brief.nextAction.cta}<Icon name="arrow" size={15} /></button>}
          <small>Source: {brief.nextAction.source}{!live && brief.nextAction.target === 'analyze' ? ' · live analysis is off in demo mode' : ''}</small>
        </div>
      </section>
    </div>

    {plan && <section className="panel impact-panel" aria-labelledby="impact-title"><PanelHeading overline="Current plan against recovery" title="What this plan would change" id="impact-title" tag="Modeled, not approved" />
      <OutcomeComparison baseline={recovery!.baseline.outcome} changed={plan.outcome} changedLabel="With this plan" /></section>}

    <ProjectDetail folded={Boolean(props.executive)}>
    <section className="metrics-grid" aria-label="Executive project metrics" aria-busy={state === 'loading'}>
      <MetricCard label="Issues on page" value={issuePage ? issues.length : '—'} detail={issuePage ? 'Query total unavailable' : state === 'error' ? 'Jira request failed' : 'Select a project to load'} />
      <MetricCard label="Open" value={issuePage ? metrics.open : '—'} detail={issuePage ? `of ${issues.length} shown` : 'Current Jira page'} />
      <MetricCard label="Elevated risk" value={issuePage ? metrics.highRisk : '—'} detail="High or critical signals" tone={metrics.highRisk ? 'critical' : undefined} />
      <MetricCard label="Past due" value={issuePage ? metrics.overdue : '—'} detail="Open issues past their due date" tone={metrics.overdue ? 'warning' : undefined} />
    </section>
    <p className="coverage-note">{issuePage ? `${source === 'scenario' ? 'The scenario holds' : 'Jira returned'} ${issues.length} issue${issues.length === 1 ? '' : 's'} on page ${issuePage.pageIndex + 1} (${issuePage.retrievalState}). ${source === 'scenario' ? 'The whole scenario fits on this page.' : 'Counts use this page only; Jira search does not provide an exact total.'}` : state === 'error' ? 'Jira data is unavailable because the request failed; no zero-result metrics are shown.' : 'Metrics appear when Jira returns project data.'} {source === 'live' ? 'Fetched with your Jira permissions.' : source === 'scenario' ? 'Synthetic data, not Jira.' : 'Local fixture, not live data.'}{issuePage?.paginationWarning && <strong> Pagination stopped: {issuePage.paginationWarning.replaceAll('_', ' ').toLowerCase()}.</strong>}</p>

    <div className="dashboard-grid">
      <section className="panel" aria-labelledby="forecast-title">
        <PanelHeading overline="Completion forecast" title="P50, P80 and P95" id="forecast-title" tag={brief.forecast ? `${brief.forecast.runCount.toLocaleString('en-US')} runs` : 'Not available'} />
        {brief.forecast ? <>
          <PercentileChart percentiles={brief.forecast} />
          <dl className="fact-row">
            <div><dt>Critical path length</dt><dd>{brief.projectDurationDays === null ? 'Unavailable' : `${brief.projectDurationDays.toFixed(2)} days`}</dd></div>
            <div><dt>Deadline probability</dt><dd>{brief.forecast.deadlineProbability === null ? 'No deadline set' : `${(brief.forecast.deadlineProbability * 100).toFixed(1)}%`}</dd></div>
          </dl>
          {brief.forecast.caution && <p className="decision-warning">{brief.forecast.caution}</p>}
          <p className="panel-foot">Business days from the seeded duration model. These are model results, not delivery commitments.</p>
        </> : <EmptyPanel>{lab.loading ? 'The analysis is running.' : lab.visibleAnalysis ? 'The current evidence does not support a forecast. Follow the recommended action to complete it.' : 'Run an analysis to calculate completion percentiles.'}</EmptyPanel>}
        <ForecastComparison analysis={lab.visibleAnalysis} />
      </section>

      <section className="panel" aria-labelledby="critical-title">
        <PanelHeading overline="Critical tasks" title="Work with no schedule slack" id="critical-title" tag={brief.criticalTasks.length ? `${brief.criticalTasks.length} critical` : 'Not available'} />
        {brief.criticalTasks.length ? <>
          <ol className="critical-list">{brief.criticalTasks.slice(0, CRITICAL_TASK_LIMIT).map((task) => <li key={task.key}><span className="issue-key">{task.key}</span><span className="critical-summary">{task.summary}</span><span className="critical-days">{task.open === false ? 'Done · ' : ''}{task.durationDays.toFixed(1)}d</span></li>)}</ol>
          {brief.criticalTasks.length > CRITICAL_TASK_LIMIT && <p className="muted">{brief.criticalTasks.length - CRITICAL_TASK_LIMIT} more are listed in the Decision Lab graph.</p>}
          <p className="panel-foot">A delay to any of these moves the modeled finish date.</p>
        </> : <EmptyPanel>{brief.forecast ? 'The engine marked no task as critical.' : 'Critical tasks appear with a complete analysis.'}</EmptyPanel>}
      </section>

      <section className="panel risk-panel" id="risk-radar" aria-labelledby="risk-title">
        <PanelHeading overline="Risk overview" title="Signals worth a closer look" id="risk-title" tag="Rule-based score" />
        <p className="panel-description">Scores add fixed points for priority, overdue dates, missing owners and missing links. They are not probabilities.</p>
        <div className="risk-table-wrap"><table className="risk-table"><thead><tr><th scope="col">Issue</th><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Risk</th><th scope="col">Score</th></tr></thead><tbody>{risks.slice(0, 6).map(({ issue, assessment }) => <tr key={issue.key} onClick={() => onSelectIssue(issue)}><td><button type="button" className="issue-cell"><strong>{issue.key}</strong><span>{issue.summary}</span></button></td><td>{issue.projectKey}</td><td>{issue.status}</td><td><span className={`risk-badge risk-${assessment.band.toLowerCase()}`}><i aria-hidden="true" />{assessment.band}</span></td><td><div className="score-cell"><span>{assessment.score}</span><div className="score-track" aria-hidden="true"><i style={{ width: `${assessment.score}%` }} /></div></div></td></tr>)}</tbody></table></div>
        {!risks.length && <EmptyPanel>Risk signals will appear when issues are available.</EmptyPanel>}
      </section>

      <div className="side-column">
      <section className="panel status-panel" aria-labelledby="status-title">
        <PanelHeading overline="Delivery pulse" title="Where work stands" id="status-title" tag="Current page" />
        <div className="status-visual">
          <div className="donut" style={{ '--done-ratio': `${issues.length ? metrics.done / issues.length * 100 : 0}%` } as CSSProperties}><div><strong>{issues.length ? `${Math.round(metrics.done / issues.length * 100)}%` : '—'}</strong><span>complete</span></div></div>
          <div className="status-legend">{Object.entries(metrics.byStatus).slice(0, 6).map(([status, count]) => <div key={status} className="legend-row"><span>{status}</span><strong>{count}</strong></div>)}{!issues.length && <p className="muted">{state === 'error' ? 'Unavailable after the Jira request failed' : 'No status data yet'}</p>}</div>
        </div>
      </section>

      <section className="panel team-panel" id="team-context" aria-labelledby="team-title">
        <PanelHeading overline="Team context" title="Capacity, in context" id="team-title" tag="Page sample" />
        <p className="panel-description">Visible ownership on this page. This is not a capacity forecast.</p>
        {team.length ? <ul className="team-list">{team.slice(0, 5).map(([name, count]) => <li className="team-row" key={name}><span className="team-name">{name === 'Unassigned' ? 'Unassigned · needs an owner' : name}</span><strong>{count}</strong><span className="load-track" aria-hidden="true"><i style={{ width: `${count / Math.max(1, issues.length) * 100}%` }} /></span></li>)}</ul> : <EmptyPanel>Team ownership will appear when issues are available.</EmptyPanel>}
      </section>
      </div>

      <section className="panel twin-panel" id="digital-twin" aria-labelledby="twin-title">
        <PanelHeading overline="Digital twin" title="Dependencies in motion" id="twin-title" tag="Interactive map" />
        <p className="panel-description">Select an issue to inspect it.</p>
        <DependencyGraph issues={issues} onSelect={onSelectIssue} />
      </section>

      <section className="panel issue-panel" aria-labelledby="recent-title">
        <PanelHeading overline="Workstream" title="Recent issue activity" id="recent-title" tag={source === 'live' ? 'Jira' : source === 'scenario' ? 'Synthetic' : 'Demo fixture'} />
        <div className="recent-list">{issues.slice(0, 5).map((issue) => <button type="button" className="recent-row" key={issue.key} onClick={() => onSelectIssue(issue)}><span className="issue-key">{issue.key}</span><span className="recent-title">{issue.summary}</span><span className="recent-status">{issue.status}</span><span className="recent-priority">{issue.priority}</span></button>)}{!issues.length && <EmptyPanel>{state === 'error' ? 'No issue rows shown because Jira retrieval failed.' : 'No issues returned for this page.'}</EmptyPanel>}</div>
        <div className="pagination"><span>{issuePage ? `${issues.length} issues on page ${issuePage.pageIndex + 1} · ${issuePage.retrievalState}` : state === 'error' ? 'Issue retrieval failed' : 'No successful Jira page loaded'}</span><div><button type="button" className="page-button" aria-label="Previous issue page" disabled={!issuePage || issuePage.pageIndex === 0 || state === 'loading'} onClick={props.onPreviousPage}>←</button><button type="button" className="page-button" aria-label="Next issue page" disabled={!issuePage?.hasMore || state === 'loading'} onClick={props.onNextPage}>→</button></div></div>
      </section>
    </div>
    </ProjectDetail>
  </>;
}

/** The Executive view starts with this closed. The Advanced view has no fold at all. */
function ProjectDetail({ folded, children }: { folded: boolean; children: ReactNode }) {
  return folded ? <details className="project-detail"><summary>Project detail: percentiles, critical tasks, risk, team and issues</summary>{children}</details> : <>{children}</>;
}

function EvidenceStrip({ evidence }: { evidence: ExecutiveBrief['evidence'] }) {
  const captured = evidence.capturedAt ? new Date(evidence.capturedAt) : null;
  return <dl className="evidence-strip" aria-label="Analysis evidence">
    <div><dt>Evidence status</dt><dd className={`tone-${evidence.tone}`}>{evidence.label}</dd></div>
    <div><dt>Last analysis</dt><dd>{captured ? <time dateTime={evidence.capturedAt!} title={`${evidence.capturedAt} UTC`}>{captured.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time> : 'None for this selection'}</dd></div>
    <div><dt>Retrieved</dt><dd>{evidence.retrieval ?? 'Not run'}</dd></div>
    <div><dt>Durations</dt><dd>{evidence.capturedAt ? `${evidence.syntheticEstimates ? `${evidence.syntheticEstimates} synthetic` : `${evidence.jiraEstimates} Jira`} · ${evidence.userAssumptions} assumed · ${evidence.missingEstimates} missing` : 'Not run'}</dd></div>
  </dl>;
}

const onboardingCopy = {
  'no-projects': { title: 'Connect TeamGuard to your first project', detail: 'Jira returned no projects your account can browse. Ask a Jira administrator for access, or create a project.' },
  'no-selection': { title: 'Choose a project to begin', detail: 'No project is selected. You can compare up to five at a time.' },
  'no-issues': { title: 'This project has no issues yet', detail: 'Jira returned no issues for this selection. TeamGuard shows results only from work your account can see.' },
};

function Onboarding({ reason, onChooseProjects, onOpenScenario, onCrisis, onJudge }: { onCrisis?: (() => void) | null; onJudge?: (() => void) | null; reason: keyof typeof onboardingCopy; onChooseProjects: () => void; onOpenScenario: (() => void) | null }) {
  return <section className="panel onboarding" aria-labelledby="onboarding-title">
    <div className="section-overline">Get started</div>
    <h2 id="onboarding-title">{onboardingCopy[reason].title}</h2>
    <p>{onboardingCopy[reason].detail}</p>
    <ol>
      <li><strong>Use any Jira project with issues.</strong><span>You need permission to browse it. No special project key is required for analysis.</span></li>
      <li><strong>Add an original estimate to each issue.</strong><span>If estimates are missing, you can enter scenario durations in the Decision Lab.</span></li>
      <li><strong>Connect dependent work with “Blocks” links.</strong><span>These links define the critical path. Other link types are ignored.</span></li>
      <li><strong>Run the analysis from this page.</strong><span>The forecast, critical tasks and next action then appear here.</span></li>
    </ol>
    <div className="receipt-actions">
      {onJudge && <button type="button" className="button button-primary" onClick={onJudge}>Start the 3-minute evaluation</button>}
      <button type="button" className={`button ${onJudge ? '' : 'button-primary'}`} onClick={onChooseProjects}>Select a project</button>
      {onCrisis && <button type="button" className="button" onClick={onCrisis}>Open Enterprise Crisis Lab</button>}
      {onOpenScenario && <button type="button" className="button" onClick={onOpenScenario}>Explore with synthetic data</button>}
    </div>
    <p className="panel-foot">No Jira history is required: Scenario Lab runs immediately on synthetic data with zero Jira writes. The reserved TGEXEC project is needed only for governed Jira annotations. Governance &amp; Execution explains that setup.</p>
  </section>;
}

function MetricCard({ label, value, detail, tone, loading }: { label: string; value: string | number; detail: ReactNode; tone?: 'critical' | 'warning'; loading?: boolean }) {
  return <article className={`metric-card ${tone ? `metric-${tone}` : ''}`}><span className="metric-label">{label}</span><strong className="metric-value">{loading ? <i className="skeleton" aria-hidden="true" /> : value}</strong><span className="metric-detail">{detail}</span></article>;
}

function PanelHeading({ overline, title, tag, id }: { overline: string; title: string; tag: string; id: string }) {
  return <div className="panel-heading"><div><div className="section-overline">{overline}</div><h2 id={id}>{title}</h2></div><span className="panel-tag">{tag}</span></div>;
}

function EmptyPanel({ children }: { children: ReactNode }) {
  return <div className="empty-inline">{children}</div>;
}

import { DecisionImmune } from '../immune/DecisionImmune';
import { ImmuneEvidenceProvider, immuneScopeKey, useImmuneEvidence } from '../immune/EvidenceSignals';
import React, { CSSProperties, ErrorInfo, ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { jiraApi } from '../lib/api';
import { demoIssues, demoProjects } from '../lib/demo';
import { scoreIssue } from '../lib/risk';
import { buildExecutiveDecision } from '../lib/executiveDecision';
import { DecisionEvents } from '../components/DecisionEvents';
import { EvidenceInspector } from '../components/EvidenceInspector';
import { workspaceViews } from '../lib/workspaces';
import { closeWelcome, welcomeSeen } from '../lib/firstUse';
import { checkSetup } from '../lib/setupCheck';
import { filterProjects, mergeProjects } from '../lib/projectSearch';
import { CommandPalette, type Command } from '../components/CommandPalette';
import { CommandCenter, type AppState } from '../components/CommandCenter';
import { DecisionBriefView } from '../components/DecisionBriefView';
import { DecisionPackPanel } from '../components/DecisionPack';
import { DecisionReplay } from '../components/DecisionReplay';
import { DecisionTwin } from '../components/DecisionTwin';
import { CrossProject } from '../components/CrossProject';
import GraphPilot from '../jira-issue-panel/GraphPilot';
import { DecisionLabView } from '../components/DecisionLab';
import { ExecutiveVerdict } from '../components/ExecutiveVerdict';
import { ExecutionPill } from '../components/ExecutionStatus';
import { GovernanceView } from '../components/GovernanceWorkspace';
import { ActivityHistory, FeedbackProvider, useFeedback } from '../components/Feedback';
import { IntegrityLab } from '../components/IntegrityLab';
import { PerformanceCheck } from '../components/PerformanceCheck';
import { DecisionPassportPanel } from '../components/DecisionPassport';
import { usePassport } from '../components/usePassport';
import { useSolverEvidence, useSolverInput } from '../components/useSolverEvidence';
import { Guide, Welcome, type QuickStep } from '../components/Guide';
import { exitDurationMs } from '../components/Dialog';
import { JudgeDock, JudgeExperience, type StepIntent } from '../judge/JudgeExperience';
import { judgeSteps, type JudgeMode, type JudgeSnapshot, type JudgeStepId, type ReceiptState } from '../judge/judge-path';
import { HistoryAccuracy } from '../components/HistoryAccuracy';
import { Icon } from '../components/Icon';
import { ReleaseRescue } from '../components/ReleaseRescue';
import { IncidentRecurrence } from '../components/IncidentRecurrence';
import { IntelligencePanel, IntelligenceSummary } from '../components/IntelligencePanel';
import { EnterpriseJobs } from '../components/EnterpriseJobs';
import { useIntelligence } from '../components/useIntelligence';
import { ScenarioBanner, ScenarioGovernance } from '../components/ScenarioLab';
import { SettingsCenter } from '../components/SettingsCenter';
import { Sidebar } from '../components/Sidebar';
import { SubNav } from '../components/SubNav';
import { TrustCenter } from '../components/TrustCenter';
import { useDecisionLab } from '../components/useDecisionLab';
import { useRecovery } from '../components/useRecovery';
import { PolicyPlayground } from '../components/PolicyPlayground';
import { usePlayground } from '../components/usePlayground';
import { PlanApprovals } from '../components/PlanApprovals';
import { usePlans } from '../components/usePlans';
import { useWhatIf } from '../components/useWhatIf';
import { WhatIf } from '../components/WhatIf';
import { useHistory } from '../components/useHistory';
import { useVerdictPolicy } from '../components/useVerdictPolicy';
import { useGovernance } from '../components/useGovernance';
import { usePreferences, type PreferencesController } from '../lib/preferences';
import { loadProjectSelection, loadWorkspace, saveProjectSelection, saveWorkspace, workspaces, type WorkspaceId } from '../lib/workspaces';
import type { ApiFailure, DataSource, IssuePage, JiraIssue, Project, Scenario } from '../types';

const demo = import.meta.env.DEV && new URLSearchParams(window.location.search).get('demo') === '1';
const failOnceDemo = demo && new URLSearchParams(window.location.search).get('recovery') === '1';

class ErrorBoundary extends React.Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('TeamGuard UI boundary caught an error', { name: error.name, componentStack: info.componentStack }); }
  render() {
    if (this.state.failed) return <main className="fatal-state"><div className="fatal-mark">!</div><h1>We hit a display issue</h1><p>Your Jira data is unchanged. Reload the page to try again.</p><button className="button button-primary" onClick={() => window.location.reload()}>Reload dashboard</button></main>;
    return this.props.children;
  }
}

/** The boundary sits outside the dashboard, so it also catches failures in shared state. */
export default function App() {
  return <ErrorBoundary><Root /></ErrorBoundary>;
}

function Root() {
  const settings = usePreferences();
  return <FeedbackProvider toasts={settings.preferences.toasts}><ImmuneEvidenceProvider><Dashboard settings={settings} /></ImmuneEvidenceProvider></FeedbackProvider>;
}

function Dashboard({ settings }: { settings: PreferencesController }) {
  const { dark, collapsed } = settings;
  const { notify, confirm } = useFeedback();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectHasMore, setProjectHasMore] = useState(false);
  const [projectPageLimitReached, setProjectPageLimitReached] = useState(false);
  const [projectLoading, setProjectLoading] = useState(false);
  const [popoverPosition, setPopoverPosition] = useState<CSSProperties | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [issuePage, setIssuePage] = useState<IssuePage | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCursors, setPageCursors] = useState<(string | null)[]>([null]);
  const [pageCache, setPageCache] = useState<Record<number, IssuePage>>({});
  const [loadVersion, setLoadVersion] = useState(0);
  const [state, setState] = useState<AppState>('loading');
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  // Project discovery fails separately, so a search never hides loaded issues.
  const [discoveryFailure, setDiscoveryFailure] = useState<ApiFailure | null>(null);
  const [selectionNotice, setSelectionNotice] = useState('');
  const [query, setQuery] = useState('');
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const projectPickerRef = useRef<HTMLButtonElement>(null);
  const projectPopoverRef = useRef<HTMLDivElement>(null);
  const projectSearchRef = useRef<HTMLInputElement>(null);
  const projectDiscoveryRef = useRef({ query: '', nextStartAt: 0, hasMore: false, pageCount: 0 });
  const projectRequestRef = useRef(0);
  const restorePending = useRef(true);
  // True while the newest project discovery is in flight. Until it settles, an empty
  // selection means "not known yet", not "no projects" (Staging defect S1).
  const discoveringRef = useRef(true);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [active, setActive] = useState<WorkspaceId>(() => loadWorkspace(settings.preferences.startup));
  const scrollPaneRef = useRef<HTMLElement>(null);
  const pageTitleRef = useRef<HTMLHeadingElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const scrollPositions = useRef<Partial<Record<WorkspaceId, number>>>({});
  const focusTitle = useRef(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openPanel, setOpenPanel] = useState<'settings' | 'activity' | 'guide' | 'palette' | 'evidence' | 'judge' | null>(null);
  // The Judge Experience session: its mode, when its clock started and which panels were opened.
  // It lives only in memory; nothing about it is stored or sent.
  const [judge, setJudge] = useState<{ mode: JudgeMode; startedAt: number; visited: JudgeStepId[] } | null>(null);
  const [welcome, setWelcome] = useState(() => !welcomeSeen());
  // One click opens the scenario, searches for a rescue and shows the verdict.
  const [crisis, setCrisis] = useState<'off' | 'opening' | 'calculating'>('off');
  const crisisStart = useRef(0);
  // The time belongs to one result. Any later analysis makes it out of date.
  const [crisisTime, setCrisisTime] = useState<{ seconds: number; analysis: unknown } | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<JiraIssue | null>(null);
  const [rememberedProjects, setRememberedProjects] = useState<string[]>([]);
  const demoRetryAvailable = useRef(false);
  const [scenario, setScenario] = useState<Scenario | null>(null);
  // Forge cannot cancel a request. A newer choice raises this number instead, and
  // a scenario that arrives with an older number is ignored.
  const scenarioRequest = useRef(0);
  const [views, setViews] = useState<Partial<Record<WorkspaceId, string>>>({});
  const source: DataSource = demo ? 'demo' : scenario ? 'scenario' : 'live';
  // Module state lives here, not in the module views. Only the active view is
  // mounted, while project switches and lease expiry still reach every module.
  // Opening the scenario counts as a context switch: results and consent are dropped.
  const labKeys = useMemo(() => scenario ? [scenario.projectKey] : selected, [scenario, selected]);
  const governance = useGovernance(scenario ? 'synthetic-scenario' : selected.join(','));
  const lab = useDecisionLab(labKeys, !demo, scenario, governance.identityEpoch);
  const recovery = useRecovery(lab);
  const intelligence = useIntelligence(lab, recovery);
  const playground = usePlayground(recovery.view);
  const whatIf = useWhatIf(lab, settings.preferences.autoWhatIf);
  const history = useHistory(lab);
  const policy = useVerdictPolicy(recovery.targetProbability, lab.selectionKey);
  const immune = useImmuneEvidence();
  const immuneScope = immuneScopeKey(lab.selectionKey, lab.seed, lab.deadline, lab.assumptionInputs, recovery.inputs, policy.policy, lab.visibleAnalysis?.inputHash ?? null).scope;
  useEffect(() => { immune.bind(immuneScope); }, [immuneScope, immune.bind]);
  const receiptCheck = lab.receiptVerifications.current ?? null;
  const decision = useMemo(() => buildExecutiveDecision(lab.visibleAnalysis, receiptCheck, policy.policy, history.data), [lab.visibleAnalysis, receiptCheck, policy.policy, history.data]);
  const plans = usePlans(lab, active === 'governance-execution');
  const scenarioPage = useMemo<IssuePage | null>(() => scenario && { issues: scenario.issues, pageIndex: 0, pageSize: scenario.issues.length, retrievalState: 'complete', hasMore: false, nextPageToken: null, paginationWarning: null }, [scenario]);
  const workspace = workspaces.find((item) => item.id === active)!;

  useEffect(() => {
    // Forge sizes an embedded frame from its content. The shell fills the frame
    // instead, so it needs a floor or the two would settle at a tiny height.
    if (window.self !== window.top) {
      const floor = Math.round(Math.min(960, Math.max(560, window.screen.availHeight - 220)));
      document.documentElement.style.setProperty('--shell-floor', `${floor}px`);
    }
  }, []);

  useLayoutEffect(() => {
    // Every workspace owns its scroll offset, and starts at the top on first visit.
    if (scrollPaneRef.current) scrollPaneRef.current.scrollTop = scrollPositions.current[active] ?? 0;
    if (focusTitle.current) pageTitleRef.current?.focus({ preventScroll: true });
    focusTitle.current = false;
    document.title = `${workspace.label} · TeamGuard AI`;
    saveWorkspace(active);
  }, [active, workspace]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    document.querySelector<HTMLElement>('#workspace-sidebar [aria-current="page"]')?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileMenuOpen(false);
      menuButtonRef.current?.focus();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mobileMenuOpen]);

  useEffect(() => {
    // Jira has its own Ctrl/Cmd+K. Key presses only reach this frame while the focus
    // is inside it, so this shortcut never takes the key away from Jira.
    const openPalette = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      event.preventDefault();
      // Another open dialog keeps the focus. It must be answered or closed first.
      if (!document.querySelector('[aria-modal="true"]')) setOpenPanel('palette');
    };
    document.addEventListener('keydown', openPalette);
    return () => document.removeEventListener('keydown', openPalette);
  }, []);

  const loadProjects = useCallback(async (searchQuery = '', append = false) => {
    const requestId = ++projectRequestRef.current;
    // With a selection, the page state belongs to its issues, not to this search.
    const setDiscoveryState = (next: AppState) => {
      // Only the newest request settles discovery; an older answer has already been superseded.
      if (next !== 'loading' && requestId === projectRequestRef.current) discoveringRef.current = false;
      if (!selectedRef.current.length) setState(next);
    };
    discoveringRef.current = true;
    setDiscoveryState('loading'); setDiscoveryFailure(null);
    setProjectLoading(true);
    const normalizedQuery = searchQuery.trim();
    const sameQueryPage = append && projectDiscoveryRef.current.query === normalizedQuery;
    const startAt = sameQueryPage ? projectDiscoveryRef.current.nextStartAt : 0;
    if (!sameQueryPage) { projectDiscoveryRef.current = { query: normalizedQuery, nextStartAt: 0, hasMore: false, pageCount: 0 }; setProjectHasMore(false); setProjectPageLimitReached(false); }
    if (demo) {
      if (failOnceDemo && !demoRetryAvailable.current) { setDiscoveryFailure({ code: 'DEMO_FAILURE', message: 'The isolated demo service is temporarily unavailable.', retryable: true }); setProjectLoading(false); discoveringRef.current = false; setState('error'); return; }
      projectDiscoveryRef.current = { query: normalizedQuery, nextStartAt: demoProjects.length, hasMore: false, pageCount: 1 };
      setProjects(demoProjects); setProjectHasMore(false); setProjectLoading(false); setSelected((current) => current.length ? current : [demoProjects[0].key]); discoveringRef.current = false; setState('ready'); return;
    }
    try {
      const result = await jiraApi.projects(normalizedQuery, startAt);
      if (requestId !== projectRequestRef.current) return;
      if (!result.ok) { setProjectLoading(false); setDiscoveryFailure(result.error); setDiscoveryState('error'); return; }
      // After a reload, offer back the user's last choice. Jira must return each
      // key to this account now; unconfirmed keys are dropped, not selected.
      const saved = restorePending.current ? loadProjectSelection() : [];
      const missing = saved.filter((key) => !result.data.projects.some((project) => project.key === key));
      const lookups = await Promise.all(missing.map((key) => jiraApi.projects(key, 0).catch(() => null)));
      if (requestId !== projectRequestRef.current) return;
      const initialLoad = restorePending.current;
      restorePending.current = false;
      const found = lookups.flatMap((lookup, index) => lookup?.ok ? lookup.data.projects.filter((project) => project.key === missing[index]) : []);
      const available = mergeProjects(result.data.projects, found);
      const restored = saved.filter((key) => available.some((project) => project.key === key));
      const pageCount = (sameQueryPage ? projectDiscoveryRef.current.pageCount : 0) + 1;
      setProjectLoading(false);
      const canLoadMore = result.data.hasMore && pageCount < 20;
      projectDiscoveryRef.current = { query: normalizedQuery, nextStartAt: result.data.nextStartAt ?? startAt, hasMore: canLoadMore, pageCount };
      setProjects((current) => sameQueryPage ? mergeProjects(current, available) : available);
      setProjectHasMore(canLoadMore);
      setProjectPageLimitReached(result.data.pageLimitReached || (result.data.hasMore && !canLoadMore));
      // Only the first load may choose a project, and it always says so. A later
      // search lists projects without selecting one.
      if (initialLoad && !selectedRef.current.length) {
        const automatic = restored.length ? [] : available.slice(0, 1).map((project) => project.key);
        const unavailable = saved.filter((key) => !restored.includes(key));
        setSelected(restored.length ? restored : automatic);
        setSelectionNotice([
          unavailable.length ? `Jira did not return ${unavailable.join(', ')} for your account, so your last selection could not be fully restored.` : '',
          automatic.length ? `${automatic[0]} was selected automatically because it is the first project Jira returned.` : '',
        ].filter(Boolean).join(' '));
      }
      setDiscoveryState(available.length || sameQueryPage ? 'ready' : 'empty');
    } catch (error) {
      if (requestId === projectRequestRef.current) {
        setProjectLoading(false);
        setDiscoveryFailure({ code: 'NETWORK_ERROR', message: error instanceof Error ? error.message : 'Could not contact Jira.', retryable: true }); setDiscoveryState('error');
      }
    }
  }, []);

  useLayoutEffect(() => {
    if (!projectMenuOpen) { setPopoverPosition(null); return; }
    const updatePosition = () => {
      const trigger = projectPickerRef.current;
      const popover = projectPopoverRef.current;
      if (!trigger || !popover) return;
      const anchor = trigger.getBoundingClientRect();
      const viewportPadding = 12;
      const width = Math.max(0, Math.min(340, window.innerWidth - viewportPadding * 2));
      const height = Math.max(0, Math.min(popover.scrollHeight, window.innerHeight - viewportPadding * 2));
      const below = window.innerHeight - anchor.bottom;
      const placeAbove = below < height + 8 && anchor.top > below;
      const top = Math.min(Math.max(viewportPadding, placeAbove ? anchor.top - height - 8 : anchor.bottom + 8), Math.max(viewportPadding, window.innerHeight - height - viewportPadding));
      const left = Math.min(Math.max(viewportPadding, anchor.left), window.innerWidth - width - viewportPadding);
      setPopoverPosition({ position: 'fixed', top, left, width, maxHeight: `calc(100dvh - ${viewportPadding * 2}px)` });
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (target.closest?.('.modal-backdrop, .toast-region')) return;
      if (!projectPopoverRef.current?.contains(target) && !projectPickerRef.current?.contains(target)) setProjectMenuOpen(false);
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [projectMenuOpen, projects.length, query, projectHasMore]);

  useEffect(() => { void loadProjects(); }, [loadProjects]);

  // Each opening starts with an empty search. If the last search replaced the
  // loaded list with its results, read the full list again.
  useEffect(() => {
    if (!projectMenuOpen) return;
    setQuery('');
    if (projectDiscoveryRef.current.query) void loadProjects();
  }, [projectMenuOpen, loadProjects]);
  // The list is hidden until it has a position, and a hidden field cannot take
  // the focus. So focus it once the position is known, not with autoFocus.
  const popoverShown = projectMenuOpen && popoverPosition !== null;
  useEffect(() => { if (popoverShown) projectSearchRef.current?.focus(); }, [popoverShown]);

  useEffect(() => {
    let current = true;
    async function loadIssues() {
      // With nothing selected, project discovery owns the page state: it says loading,
      // empty or failed once Jira has answered. Never conclude "empty" before that.
      if (!selected.length) { setIssuePage(null); setFailure(null); if (!discoveringRef.current) setState('empty'); return; }
      const cached = pageCache[pageIndex];
      if (cached) {
        setIssuePage(cached);
        setFailure(null);
        setState(cached.retrievalState === 'empty' ? 'empty' : 'ready');
        return;
      }
      setState('loading'); setFailure(null);
      setIssuePage(null);
      if (demo) {
        const matching = demoIssues.filter((issue) => selected.includes(issue.projectKey));
        const pageIssues = matching.slice(pageIndex * 20, (pageIndex + 1) * 20);
        const data: IssuePage = { issues: pageIssues, pageIndex, pageSize: 20, retrievalState: pageIssues.length ? 'complete' : 'empty', hasMore: false, nextPageToken: null, paginationWarning: null };
        if (current) { setIssuePage(data); setPageCache((cache) => ({ ...cache, [pageIndex]: data })); setState(data.retrievalState === 'empty' ? 'empty' : 'ready'); }
        return;
      }
      try {
        const cursor = pageCursors[pageIndex] ?? null;
        const seenTokens = pageCursors.slice(1, pageIndex + 1).filter((token): token is string => token !== null);
        const seenIssueIds = Object.values(pageCache).filter((page) => page.pageIndex < pageIndex).flatMap((page) => page.issues.map((issue) => issue.id));
        const result = await jiraApi.issues(selected, pageIndex, cursor, seenTokens, 20, seenIssueIds);
        if (!current) return;
        if (!result.ok) { setFailure(result.error); setState('error'); return; }
        setIssuePage(result.data);
        setPageCache((cache) => ({ ...cache, [pageIndex]: result.data }));
        setState(result.data.retrievalState === 'empty' ? 'empty' : 'ready');
      } catch (error) {
        if (current) { setFailure({ code: 'NETWORK_ERROR', message: error instanceof Error ? error.message : 'Could not contact Jira.', retryable: true }); setState('error'); }
      }
    }
    void loadIssues();
    return () => { current = false; };
  }, [selected, pageIndex, pageCursors, pageCache, loadVersion, demo]);

  const visibleFailure = failure ?? discoveryFailure;
  const visibleProjects = filterProjects(projects, query);
  const selectionLabel = selected.length ? `${selected.length} project${selected.length > 1 ? 's' : ''} selected` : 'Choose projects';

  const forgetProjects = () => {
    saveProjectSelection([]); setRememberedProjects([]);
    notify({ tone: 'positive', title: 'Remembered projects cleared', detail: 'The current selection stays open until you reload.' });
  };
  const toggleProject = async (key: string) => {
    // A switch clears project-specific inputs, so ask before typed work is lost.
    if (lab.hasUnsavedInputs && !await confirm({ title: 'Discard scenario inputs?', body: 'Changing the project clears the duration assumptions and proposals you entered for the current selection. They are not saved.', confirmLabel: 'Discard and change' })) return;
    setPageIndex(0); setPageCursors([null]); setPageCache({}); setLoadVersion(0); setIssuePage(null);
    if (!selected.includes(key) && selected.length >= 5) { setFailure({ code: 'PROJECT_LIMIT', message: 'Select up to 5 projects at a time.', retryable: false }); return; }
    scenarioRequest.current += 1;
    const next = selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key];
    setSelected(next); setSelectionNotice('');
    // Only a deliberate choice is remembered, never an automatic fallback.
    if (!demo) saveProjectSelection(next);
  };
  const openView = (id: WorkspaceId, view: string, resetScroll = false) => {
    setViews((current) => ({ ...current, [id]: view }));
    if (resetScroll) {
      scrollPositions.current[id] = 0;
      if (id === active && scrollPaneRef.current) scrollPaneRef.current.scrollTop = 0;
    }
  };
  /** `keepPanel` leaves the Judge Experience open so the verdict can be watched arriving there. */
  const startCrisis = async (keepPanel = false) => {
    crisisStart.current = performance.now(); setCrisisTime(null); if (!keepPanel) setOpenPanel(null); setCrisis('opening');
    // An open scenario is reused. Otherwise this asks before typed work is lost.
    if (!scenario && !await toggleScenario()) setCrisis('off');
  };
  useEffect(() => {
    // Wait until the scenario's own deadline and target are in place. Searching one
    // render earlier would use the values of the previous context.
    if (crisis === 'opening' && scenario && lab.deadline === scenario.deadline.slice(0, 10) && recovery.targetProbability === scenario.targetProbability) { setCrisis('calculating'); navigate('command-center', 'brief'); recovery.find(); }
  }, [crisis, scenario, lab.deadline, recovery.targetProbability]);
  useEffect(() => {
    if (crisis !== 'calculating' || lab.loading) return;
    setCrisis('off');
    if (decision?.view) setCrisisTime({ seconds: (performance.now() - crisisStart.current) / 1000, analysis: lab.visibleAnalysis });
  }, [crisis, lab.loading, lab.error, decision]);
  const toggleScenario = async (): Promise<boolean> => {
    setMobileMenuOpen(false);
    if (lab.hasUnsavedInputs && !await confirm({ title: 'Discard scenario inputs?', body: 'Switching between Jira and synthetic data clears the duration assumptions and proposals you entered. They are not saved.', confirmLabel: 'Discard and switch' })) return false;
    const request = ++scenarioRequest.current;
    if (scenario) { setScenario(null); notify({ title: 'Returned to Jira data', detail: 'Synthetic results were discarded.' }); return false; }
    try {
      const result = await jiraApi.scenario();
      if (request !== scenarioRequest.current) return false;
      if (!result.ok) { notify({ tone: 'critical', title: 'Scenario not opened', detail: result.error.message }); return false; }
      setProjectMenuOpen(false); setSelectedIssue(null);
      setScenario(result.data);
      notify({ title: 'Synthetic scenario opened', detail: 'Nothing here comes from Jira.', scope: result.data.title });
      return true;
    } catch { if (request === scenarioRequest.current) notify({ tone: 'critical', title: 'Scenario not opened', detail: 'The resolver could not be reached.' }); return false; }
  };
  const navigate = (id: WorkspaceId, view?: string) => {
    setMobileMenuOpen(false);
    if (view) openView(id, view, true);
    if (id === active) return;
    scrollPositions.current[active] = scrollPaneRef.current?.scrollTop ?? 0;
    focusTitle.current = true;
    setActive(id);
  };
  const refresh = async () => {
    if (!selected.length || (!failure && discoveryFailure)) { if (failOnceDemo) demoRetryAvailable.current = true; await loadProjects(query); return; }
    setState('loading'); setFailure(null); setIssuePage(null); setPageCache({}); setLoadVersion((version) => version + 1);
  };

  const openSettings = () => { setMobileMenuOpen(false); setRememberedProjects(loadProjectSelection()); setOpenPanel('settings'); };
  const view = workspaceViews[active]?.find((item) => item.id === (views[active] ?? workspaceViews[active]![0].id));
  const canAnalyze = !demo && labKeys.length > 0 && !lab.loading;
  const commands: Command[] = [
    ...workspaces.flatMap((item) => [
      { id: item.id, group: 'Go to', label: item.label, icon: item.icon, run: () => navigate(item.id) } as Command,
      ...(workspaceViews[item.id] ?? []).map((sub): Command => ({ id: `${item.id}-${sub.id}`, group: 'Go to', label: sub.label, hint: item.label, icon: item.icon, run: () => navigate(item.id, sub.id) })),
    ]),
    ...(canAnalyze ? [{ id: 'run', group: 'Action', label: 'Run the analysis', icon: 'arrow', also: 'forecast calculate', run: () => void lab.run() }, { id: 'rescue', group: 'Action', label: 'Find recovery options now', icon: 'arrow', also: 'rescue plan', run: () => { navigate('decision-lab', 'rescue'); recovery.find(); } }] as Command[] : []),
    ...(!demo ? [{ id: 'crisis', group: 'Action', label: 'Open Enterprise Crisis Lab', icon: 'scenario', also: 'synthetic demo', run: () => void startCrisis() }, { id: 'scenario', group: 'Action', label: scenario ? 'Return to Jira data' : 'Open the synthetic scenario', icon: 'scenario', run: () => void toggleScenario() }] as Command[] : []),
    ...(!scenario ? [{ id: 'projects', group: 'Action', label: 'Choose projects', icon: 'project', run: () => setProjectMenuOpen(true) } as Command] : []),
    ...(lab.visibleAnalysis ? [{ id: 'evidence', group: 'Open', label: 'Evidence Inspector', icon: 'inspect', also: 'receipt hash durations', run: () => setOpenPanel('evidence') } as Command] : []),
    { id: 'activity', group: 'Open', label: 'Activity history', icon: 'activity', also: 'notifications', run: () => setOpenPanel('activity') },
    { id: 'guide', group: 'Open', label: 'Guide and setup check', icon: 'guide', also: 'help tour quick start', run: () => setOpenPanel('guide') },
    { id: 'judge', group: 'Open', label: 'Judge Experience: 3-minute evaluation', icon: 'guide', also: 'judge evaluation demo walkthrough verified', run: () => openJudge() },
    { id: 'settings', group: 'Open', label: 'Settings', icon: 'settings', also: 'theme appearance accent density', run: openSettings },
    ...([['jira', 'Match Jira Theme'], ['light', 'Professional Light'], ['dark', 'Obsidian Dark'], ['midnight', 'Midnight Navy'], ['contrast', 'High Contrast']] as const).map(([theme, label]): Command => ({ id: `theme-${theme}`, group: 'Theme', label, icon: 'sun', run: () => settings.update({ theme }) })),
  ];

  // Each step is judged from what the page holds. Closing the guide first lets the result be seen.
  const step = (run: () => void) => () => { setOpenPanel(null); run(); };
  const quick: QuickStep[] = [
    { id: 'project', title: 'Choose a project', detail: 'Any project you can browse, up to five.', done: labKeys.length > 0, action: 'Choose', run: step(() => setProjectMenuOpen(true)) },
    { id: 'forecast', title: 'Run the forecast', detail: 'It needs an estimate for each issue.', done: lab.visibleAnalysis?.state === 'complete', action: lab.visibleAnalysis ? 'Complete it' : 'Run', run: lab.visibleAnalysis ? step(() => navigate('decision-lab', 'schedule')) : canAnalyze ? step(() => { navigate('command-center', 'overview'); void lab.run(); }) : null },
    { id: 'rescue', title: 'Find recovery options', detail: 'TeamGuard tests changes against your limits.', done: Boolean(decision?.view), action: 'Open', run: step(() => navigate('decision-lab', 'rescue')) },
    { id: 'verify', title: 'Verify the receipt', detail: 'It proves that the numbers follow from the inputs.', done: lab.receiptVerifications.current?.status === 'verified', action: 'Open', run: step(() => navigate('decision-trust')) },
  ];

  const passport = usePassport(lab, decision?.view ?? null);
  const solver = useSolverEvidence(useSolverInput(decision?.view?.policy?.review, lab.currentReceipt));
  const pack = <DecisionPackPanel lab={lab} decision={decision} scope={scenario?.title ?? selected.join(', ')} passport={passport.passport} />;

  // ---- Judge Experience: a guided path over the existing engines (judge/judge-path.ts) ----
  const monteCarlo = lab.visibleAnalysis?.monteCarlo;
  const currentCheck = lab.receiptVerifications.current?.status;
  const receiptState: ReceiptState = !lab.currentReceipt ? 'none' : currentCheck === 'verified' ? 'verified' : currentCheck === 'loading' ? 'loading'
    : currentCheck === 'tampered' || currentCheck === 'invalid' || currentCheck === 'unsupported-version' ? 'rejected' : 'unchecked';
  const judgeSnapshot: JudgeSnapshot = {
    mode: judge?.mode ?? 'sandbox', synthetic: Boolean(scenario), resolverAvailable: !demo, projectCount: labKeys.length,
    busy: lab.loading || crisis !== 'off', analysisState: lab.visibleAnalysis?.state ?? null,
    verdict: decision?.verdict ?? null, reasons: decision?.reasons ?? [], cautions: decision?.cautions ?? [], improve: decision?.improve ?? [],
    probability: decision?.probability ?? null, target: decision?.target ?? null, deadline: decision?.deadline ?? null,
    p50Days: monteCarlo?.completionDays?.p50Days ?? null, p80Days: monteCarlo?.completionDays?.p80Days ?? null, p95Days: monteCarlo?.completionDays?.p95Days ?? null,
    runCount: monteCarlo?.runCount ?? null, issueCount: lab.visibleAnalysis?.evidence.issues.length ?? null, linkCount: lab.visibleAnalysis?.graph.edgeCount ?? null,
    recoverySearched: Boolean(decision?.view), alternatives: decision?.view?.alternatives.length ?? 0,
    plan: decision?.plan && decision.view ? { label: decision.plan.label, from: decision.view.baseline.outcome.deadlineProbability, to: decision.plan.outcome.deadlineProbability } : null,
    receipt: receiptState, passportBuilt: Boolean(passport.passport),
    secondsToVerdict: crisisTime !== null && crisisTime.analysis === lab.visibleAnalysis ? crisisTime.seconds : null,
    visited: new Set(judge?.visited ?? []),
  };
  const openJudge = (start = false) => {
    setMobileMenuOpen(false);
    if (!judge) setJudge({ mode: 'sandbox', startedAt: Date.now(), visited: [] });
    setOpenPanel('judge');
    if (start && !demo && !scenario) void startCrisis(true);
  };
  const markVisited = (id: JudgeStepId) => setJudge((current) => current && !current.visited.includes(id) ? { ...current, visited: [...current.visited, id] } : current);
  const reveal = (selector: string) => window.setTimeout(() => document.querySelector(selector)?.scrollIntoView({ block: 'start', behavior: exitDurationMs() > 0 ? 'smooth' : 'auto' }), 80);
  const changeJudgeMode = (mode: JudgeMode) => {
    setJudge((current) => current ? { ...current, mode, visited: [] } : { mode, startedAt: Date.now(), visited: [] });
    // Live mode leaves the synthetic scenario; the existing switch asks before typed inputs are lost.
    if (mode === 'live' && scenario) void toggleScenario();
  };
  const runJudgeStep = (id: JudgeStepId, intent: StepIntent) => {
    const action = judgeSteps(judgeSnapshot).find((step) => step.id === id)?.action ?? null;
    switch (id) {
      case 'verdict':
        if (action === 'Return to Jira') { void toggleScenario(); return; }
        if (action === 'Choose project') { setOpenPanel(null); setProjectMenuOpen(true); return; }
        if (action === 'Run it') {
          if (judgeSnapshot.mode === 'sandbox') { void startCrisis(intent === 'run'); return; }
          if (canAnalyze) { navigate('command-center', 'brief'); void lab.run(); }
          return;
        }
        navigate('command-center', 'brief'); return;
      case 'immune': markVisited('immune'); navigate('command-center', 'brief'); reveal('[data-testid="decision-immune"]'); return;
      case 'rescue':
        if (action === 'Find options') { recovery.find(); return; }
        navigate('decision-lab', 'rescue'); return;
      case 'twin': markVisited('twin'); navigate('decision-trust'); reveal('[data-testid="decision-twin"]'); return;
      case 'receipt':
        if (action === 'Verify now') { lab.runReceiptVerification('current', lab.currentReceiptJson); return; }
        navigate('decision-trust'); return;
      case 'passport':
        if (action === 'Build it') { void passport.build(); return; }
        navigate('decision-trust'); reveal('.passport-panel'); return;
      case 'forensics': markVisited('forensics'); setOpenPanel('evidence'); return;
    }
  };

  const goToNextPage = () => {
    if (!issuePage?.hasMore || !issuePage.nextPageToken) return;
    const nextIndex = pageIndex + 1;
    setPageCursors((current) => [...current.slice(0, nextIndex), issuePage.nextPageToken]);
    setPageIndex(nextIndex);
    setLoadVersion(0);
  };

  const projectPopover = projectMenuOpen ? createPortal(<div
    id="project-picker-popover"
    ref={projectPopoverRef}
    className="project-popover"
    role="dialog"
    aria-label="Choose Jira projects"
    aria-busy={projectLoading}
    style={popoverPosition ?? { position: 'fixed', visibility: 'hidden' }}
    onKeyDown={(event) => {
      if (event.key === 'Escape') { setProjectMenuOpen(false); projectPickerRef.current?.focus(); }
    }}
  >
    <label className="search-project"><Icon name="search" size={15} /><input
      aria-label="Search projects"
      placeholder="Search project key or name"
      value={query}
      ref={projectSearchRef}
      onChange={(event) => setQuery(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') void loadProjects(query); }}
    /></label>
    <div className="project-options" aria-label="Visible Jira projects">
      {visibleProjects.map((project) => <label className="project-option" key={project.key}>
        <input type="checkbox" aria-label={`${project.name} (${project.key})`} checked={selected.includes(project.key)} disabled={!selected.includes(project.key) && selected.length >= 5} onChange={() => void toggleProject(project.key)} />
        <span className="project-avatar" aria-hidden="true">{project.key.slice(0, 1)}</span>
        <span><strong>{project.name}</strong><small>{project.key} · {project.projectTypeKey}</small></span>
      </label>)}
      {!visibleProjects.length && <p className="muted tiny">{discoveryFailure ? 'Project discovery failed. Retry or check your Jira access.' : query ? 'No matching loaded projects. Search Jira to find more.' : 'No visible projects were returned for your Jira account.'}</p>}
    </div>
    {projectLoading && <p className="project-limit-note" role="status">Searching visible Jira projects…</p>}
    <div className="picker-foot"><span>Select up to 5 projects</span><div><button type="button" disabled={projectLoading} onClick={() => void loadProjects(query)}>Search Jira</button>{projectHasMore && <button type="button" disabled={projectLoading} onClick={() => void loadProjects(query, true)}>Load more</button>}</div></div>
    {projectPageLimitReached && <p className="project-limit-note" role="status">Project discovery reached its 1,000-project safety limit.</p>}
  </div>, document.body) : null;

  return <><div className={`app-shell ${collapsed ? 'is-collapsed' : ''} ${mobileMenuOpen ? 'mobile-menu-open' : ''}`}>
    {mobileMenuOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} />}
    <Sidebar active={active} collapsed={collapsed} onNavigate={(id) => navigate(id)} scenarioOpen={Boolean(scenario)} onToggleScenario={demo ? null : () => void toggleScenario()} onOpenGuide={() => { setMobileMenuOpen(false); setOpenPanel('guide'); }} onOpenActivity={() => { setMobileMenuOpen(false); setOpenPanel('activity'); }} onOpenSettings={openSettings} />
    <div className="main-area">
      <header className="topbar">
        <div className="topbar-leading">
          <button ref={menuButtonRef} className="icon-button mobile-menu-button" aria-label="Open navigation" aria-controls="workspace-sidebar" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(true)}><Icon name="menu" /></button>
          <button className="icon-button collapse-button" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-controls="workspace-sidebar" aria-expanded={!collapsed} onClick={() => settings.update({ sidebar: collapsed ? 'expanded' : 'collapsed' })}><Icon name="sidebar" /></button>
          {scenario ? <span className="selection-note" title={scenario.title}>{scenario.title}</span> : <><button ref={projectPickerRef} className="project-picker" aria-haspopup="dialog" aria-controls="project-picker-popover" aria-expanded={projectMenuOpen} onClick={() => setProjectMenuOpen(!projectMenuOpen)}><Icon name="project" size={16} /><span>{selectionLabel}</span><Icon name="chevron" size={14} /></button>
          {selected.length > 0 && <span className="selection-note" title={selected.join(' · ')}>{selected.join(' · ')}</span>}</>}
        </div>
        <div className="topbar-actions">
          <ExecutionPill governance={governance} onOpen={() => navigate('governance-execution')} />
          <button type="button" className="button button-small judge-launch" aria-label="Open the 3-minute Judge Experience" onClick={() => openJudge()}><Icon name="guide" size={15} /><span className="judge-launch-label">Judge mode</span></button>
          <div className={`source-pill source-${source}`}><i aria-hidden="true" />{source === 'live' ? 'LIVE JIRA DATA' : source === 'scenario' ? 'SYNTHETIC SCENARIO' : 'ISOLATED DEMO DATA'}</div>
          <button type="button" className="palette-button" aria-label="Command palette" title="Search pages and actions" onClick={() => setOpenPanel('palette')}><Icon name="search" size={15} /><kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></button>
          <button className="icon-button theme-button" aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`} onClick={() => settings.update({ theme: dark ? 'light' : 'dark' })}><Icon name={dark ? 'sun' : 'moon'} /></button>
        </div>
      </header>
      <main className="workspace-scroll" ref={scrollPaneRef} data-workspace={active}>
      <div className="content-wrap">
        {source === 'live' && !scenario && selected.length === 1 && selected[0] === 'TGEXEC' && <GraphPilot issueKeys={(issuePage?.issues ?? []).map(issue => issue.key)} />}
        <header className="workspace-header"><p className="breadcrumb">{scenario ? 'Synthetic scenario' : selected.join(' · ') || 'No project'}<span aria-hidden="true">/</span>{view?.label ?? workspace.overline}</p><h1 ref={pageTitleRef} tabIndex={-1}>{workspace.label}</h1><p>{workspace.description}</p></header>

        {demo && <div className="demo-banner" role="status"><strong>Isolated demo data</strong><span>These sample Jira-shaped records are local fixtures; they are not connected to a Jira site.</span></div>}
        {scenario && <ScenarioBanner scenario={scenario} brief={active !== 'command-center'} onExit={() => void toggleScenario()} />}
        {!scenario && visibleFailure && <div className="alert" role="alert"><div><strong>{visibleFailure.code === 'JIRA_ACCESS_DENIED' || visibleFailure.code === 'PROJECT_ACCESS_DENIED' ? 'Jira access needs attention' : 'Data could not be loaded'}</strong><p>{visibleFailure.message}</p></div>{visibleFailure.retryable && <button className="button button-small" onClick={refresh}>Retry</button>}</div>}
        {!scenario && selectionNotice && <div className="selection-notice" role="status"><span>{selectionNotice}</span><button type="button" className="button button-small" onClick={() => setProjectMenuOpen(true)}>Change project</button></div>}
        {!demo && welcome && !scenario && active === 'command-center' && <Welcome busy={crisis !== 'off'} onJudge={() => openJudge(true)} onCrisis={() => void startCrisis()} onGuide={() => setOpenPanel('guide')} onDismiss={() => { closeWelcome(); setWelcome(false); }} />}
        {crisis === 'calculating' && <p className="loading-strip" role="status"><span className="spinner" /> Forecasting the synthetic release and testing recovery plans…</p>}
        {crisisTime !== null && crisisTime.analysis === lab.visibleAnalysis && active === 'command-center' && <p className="muted" role="status">This verdict took {crisisTime.seconds.toFixed(1)} seconds from your click.</p>}
        {labKeys.length > 0 && (active === 'command-center' || active === 'decision-lab') && <DecisionImmune lab={lab} recovery={recovery} policy={policy.policy} decision={decision} history={history.data} onNavigate={navigate} />}
        {active === 'command-center' && <SubNav label="Command Center views" views={workspaceViews['command-center']!} active={views[active] ?? 'overview'} onChange={(view) => openView(active, view)}>
          {views[active] === 'brief' ? <>{decision && <ExecutiveVerdict decision={decision} policy={policy} recovery={recovery} />}{intelligence.result?.state === 'complete' && <IntelligenceSummary result={intelligence.result} onOpen={() => navigate('decision-lab', 'intelligence')} />}<DecisionBriefView lab={lab} scope={scenario?.title ?? selected.join(', ')} onOpenRescue={() => navigate('decision-lab', 'rescue')} />{decision && pack}</> : <CommandCenter
            executive={settings.preferences.analytics === 'executive'} onInspect={() => setOpenPanel('evidence')} decision={decision} onOpenDecision={() => openView('command-center', 'brief')}
            state={scenario ? 'ready' : state} failure={scenario ? null : selected.length ? failure : visibleFailure} source={source} live={!demo} projectKeys={labKeys} hasProjects={projects.length > 0 || Boolean(query.trim())} issuePage={scenarioPage ?? issuePage} lab={lab}
            targetProbability={recovery.targetProbability} onOpenScenario={demo ? null : () => void toggleScenario()} onCrisis={demo || welcome ? null : () => void startCrisis()} onJudge={demo || welcome ? null : () => openJudge(true)}
            onSelectIssue={setSelectedIssue} onChooseProjects={() => setProjectMenuOpen(true)} onNavigate={navigate}
            onPreviousPage={() => { setPageIndex(Math.max(0, pageIndex - 1)); setLoadVersion(0); }} onNextPage={goToNextPage}
          />}
        </SubNav>}
        {active === 'decision-lab' && <SubNav label="Decision Lab views" views={workspaceViews['decision-lab']!} active={views[active] ?? 'schedule'} onChange={(view) => openView(active, view)}>
          {views[active] === 'rescue' ? <ReleaseRescue lab={lab} recovery={recovery} plans={plans} onNavigate={navigate} /> : views[active] === 'intelligence' ? <IntelligencePanel lab={lab} recovery={recovery} intelligence={intelligence} /> : views[active] === 'policy' ? <PolicyPlayground playground={playground} view={recovery.view} onOpenRescue={() => navigate('decision-lab', 'rescue')} /> : views[active] === 'what-if' ? <WhatIf lab={lab} whatIf={whatIf} /> : views[active] === 'history' ? <><HistoryAccuracy lab={lab} history={history} onOpenScenario={demo ? null : () => void toggleScenario()} /><IncidentRecurrence source={source} projectKeys={labKeys} onNavigate={navigate} /></> : views[active] === 'cross-project' ? <CrossProject lab={lab} /> : <DecisionLabView lab={lab} />}
        </SubNav>}
        {active === 'governance-execution' && (scenario ? <ScenarioGovernance recovery={recovery} receiptHash={lab.currentReceipt?.mathematicalResultHash ?? null} onOpenRescue={() => navigate('decision-lab', 'rescue')} onNavigate={navigate} /> : <>{plans.enabled && <><PlanApprovals controller={plans} onOpenRescue={() => navigate('decision-lab', 'rescue')} />{plans.plans && <DecisionEvents plans={plans.plans} />}</>}<GovernanceView governance={governance} /></>)}
        {active === 'decision-trust' && <TrustCenter onInspect={() => setOpenPanel('evidence')} extra={<><DecisionPassportPanel passport={passport} live={lab.live} /><IntegrityLab lab={lab} passport={passport} /><DecisionReplay lab={lab} plans={plans.plans} /><DecisionTwin lab={lab} />{pack}{source === 'live' && <PerformanceCheck />}{source === 'live' && <EnterpriseJobs />}</>} lab={lab} governance={governance} onOpenLab={() => navigate('decision-lab')} />}

        <footer className="app-footer"><span>{source === 'live' ? 'Data access follows your Jira permissions.' : source === 'scenario' ? 'Synthetic scenario: no Jira data is shown.' : 'Demo mode: isolated local sample data.'}</span><span>TeamGuard supports decisions. It does not replace review. · <code data-testid="build-id">Build {typeof __TEAMGUARD_BUILD_COMMIT__ === 'string' ? __TEAMGUARD_BUILD_COMMIT__ : 'unknown'}</code></span></footer>
        {judge && openPanel === null && <div className="judge-dock-bar"><JudgeDock snapshot={judgeSnapshot} startedAt={judge.startedAt} onOpen={() => setOpenPanel('judge')} /></div>}
      </div>
      </main>
    </div>
    {projectPopover}
    {selectedIssue && <div className="modal-backdrop" role="presentation" onClick={() => setSelectedIssue(null)} onKeyDown={(event) => { if (event.key === 'Escape') setSelectedIssue(null); if (event.key === 'Tab') event.preventDefault(); /* Close is the only control. */ }}><section className="issue-modal" role="dialog" aria-modal="true" aria-labelledby="issue-modal-title" onClick={(event) => event.stopPropagation()}><button className="icon-button modal-close" aria-label="Close issue details" autoFocus onClick={() => setSelectedIssue(null)}><Icon name="close" /></button><span className="modal-kicker">{selectedIssue.key} · {selectedIssue.projectKey}</span><h2 id="issue-modal-title">{selectedIssue.summary}</h2><div className="modal-meta"><span>{selectedIssue.status}</span><span>{selectedIssue.priority}</span><span>{selectedIssue.assignee || 'Unassigned'}</span></div><div className="modal-risk"><strong>{scoreIssue(selectedIssue).band} · {scoreIssue(selectedIssue).score}/100</strong><ul>{scoreIssue(selectedIssue).reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></div><h3>Linked issues</h3>{selectedIssue.links.length ? <ul className="link-list">{selectedIssue.links.map((link) => <li key={link.issueKey}><strong>{link.issueKey}</strong> {link.type} {link.summary}</li>)}</ul> : <p className="muted">No linked issues in the Jira response.</p>}</section></div>}
  </div>
    {openPanel === 'palette' && <CommandPalette commands={commands} onClose={() => setOpenPanel(null)} />}
    {openPanel === 'activity' && <ActivityHistory onClose={() => setOpenPanel(null)} />}
    {openPanel === 'evidence' && <EvidenceInspector passport={passport} solver={solver} lab={lab} decision={decision} scope={scenario?.title ?? selected.join(', ')} onClose={() => setOpenPanel(null)} />}
    {openPanel === 'guide' && <Guide quick={quick} onNavigate={navigate} onClose={() => setOpenPanel(null)} onCrisis={demo ? null : () => void startCrisis()} setup={checkSetup({ synthetic: Boolean(scenario), state, failure: visibleFailure, projects: projects.length, selected, issuePage, analysis: lab.visibleAnalysis, history: history.data })} />}
    {openPanel === 'judge' && <JudgeExperience snapshot={judgeSnapshot} startedAt={judge?.startedAt ?? null} onMode={changeJudgeMode} onStep={runJudgeStep}
      onRestart={() => setJudge((current) => current && { ...current, startedAt: Date.now(), visited: [] })} onEnd={() => setJudge(null)} onClose={() => setOpenPanel((panel) => panel === 'judge' ? null : panel)} />}
    {openPanel === 'settings' && <SettingsCenter controller={settings} rememberedProjects={rememberedProjects} onForgetProjects={forgetProjects} onClose={() => setOpenPanel(null)} />}
  </>;
}

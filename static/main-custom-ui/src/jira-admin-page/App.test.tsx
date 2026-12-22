import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project } from '../types';

const { projects, issues, analyze, governanceCapabilities } = vi.hoisted(() => ({ projects: vi.fn(), issues: vi.fn(), analyze: vi.fn(), governanceCapabilities: vi.fn() }));
vi.mock('../lib/api', () => ({ jiraApi: { projects, issues, analyze, governanceCapabilities } }));

import App from './App';
import { DecisionLab } from '../components/DecisionLab';

const visibleProjects: Project[] = [
  { id: '1', key: 'CLSD', name: 'Cloud Service Delivery', projectTypeKey: 'software', avatarUrl: null },
  { id: '2', key: 'KTG', name: 'KING TeamGuard', projectTypeKey: 'software', avatarUrl: null },
  { id: '3', key: 'CX', name: 'Customer Experience', projectTypeKey: 'business', avatarUrl: null },
];
const projectPage = (projectsForPage: Project[]) => ({ ok: true as const, data: { projects: projectsForPage, total: projectsForPage.length, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } });
const issuePage = (keys: string[]) => ({ ok: true as const, data: { issues: keys.map((key, index) => ({ id: `${key}-${index}`, key, summary: `${key} live scoped test issue`, projectKey: key.split('-')[0], status: 'Open', statusCategory: 'new', priority: 'Medium', issueType: 'Task', assignee: null, dueDate: null, created: null, resolved: null, links: [] })), pageIndex: 0, pageSize: 20, retrievalState: 'complete' as const, hasMore: false, nextPageToken: null, paginationWarning: null } });

describe('live dashboard project selection', () => {
  beforeEach(() => {
    projects.mockReset();
    issues.mockReset();
    analyze.mockReset();
    governanceCapabilities.mockReset().mockResolvedValue({ ok: true, data: { liveExecutionEnabled: false, writeScopeActive: false, durableStorageEnabled: false, rollbackEnabled: false, blockers: ['No write scope.', 'No durable storage.', 'Requires TGEXEC validation.'] } });
    projects.mockImplementation(async (query = '') => {
      const needle = query.toLocaleLowerCase();
      return projectPage(visibleProjects.filter((project) => !needle || project.key.toLocaleLowerCase().includes(needle) || project.name.toLocaleLowerCase().includes(needle)));
    });
    issues.mockImplementation(async (keys: string[]) => issuePage(keys.map((key) => `${key}-1`)));
  });
  afterEach(() => { cleanup(); localStorage.clear(); window.history.replaceState({}, '', '/'); });

  it('searches project keys and names, and loads issues for individual and combined selections', async () => {
    render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalledWith(['CLSD'], 0, null, [], 20, []));
    fireEvent.click(screen.getByRole('button', { name: '1 project selected' }));

    const search = screen.getByRole('textbox', { name: 'Search projects' });
    fireEvent.change(search, { target: { value: 'ktg' } });
    expect(screen.getByRole('checkbox', { name: 'KING TeamGuard (KTG)' })).toBeVisible();
    expect(screen.queryByRole('checkbox', { name: 'Customer Experience (CX)' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Search Jira' }));
    await waitFor(() => expect(projects).toHaveBeenCalledWith('ktg', 0));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'KING TeamGuard (KTG)' }));
    await waitFor(() => expect(issues).toHaveBeenCalledWith(['CLSD', 'KTG'], 0, null, [], 20, []));
    expect((await screen.findAllByText('KTG-1 live scoped test issue')).length).toBeGreaterThan(0);

    fireEvent.change(search, { target: { value: 'customer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search Jira' }));
    await waitFor(() => expect(projects).toHaveBeenCalledWith('customer', 0));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Customer Experience (CX)' }));
    await waitFor(() => expect(issues).toHaveBeenCalledWith(['CLSD', 'KTG', 'CX'], 0, null, [], 20, []));
    expect((await screen.findAllByText('CX-1 live scoped test issue')).length).toBeGreaterThan(0);
  });

  it('restores only the chosen project keys after a reload, without results or authorization', async () => {
    const first = render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalledWith(['CLSD'], 0, null, [], 20, []));
    // The automatic first selection is not a choice, so it is not remembered.
    expect(localStorage.getItem('teamguard-projects')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 project selected' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'KING TeamGuard (KTG)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Cloud Service Delivery (CLSD)' }));
    await waitFor(() => expect(issues).toHaveBeenLastCalledWith(['KTG'], 0, null, [], 20, []));
    expect(localStorage.getItem('teamguard-projects')).toBe('["KTG"]');
    expect(Object.keys(localStorage).sort()).toEqual(['teamguard-projects', 'teamguard-sidebar', 'teamguard-theme', 'teamguard-workspace']);

    first.unmount(); issues.mockClear(); governanceCapabilities.mockClear();
    render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalledWith(['KTG'], 0, null, [], 20, []));
    expect(issues.mock.calls.every(([keys]) => keys.join() === 'KTG')).toBe(true);
    expect(analyze).not.toHaveBeenCalled();
    expect(governanceCapabilities).toHaveBeenCalled();
  });

  it('confirms saved projects with Jira and drops unavailable or malformed keys', async () => {
    const offPage: Project = { id: '9', key: 'TGEXEC', name: 'Execution Sandbox', projectTypeKey: 'software', avatarUrl: null };
    projects.mockImplementation(async (query = '') => projectPage(query === 'TGEXEC' ? [offPage] : query ? [] : visibleProjects));
    localStorage.setItem('teamguard-projects', JSON.stringify(['TGEXEC', 'SECRET', 'x" OR 1=1', 7]));
    const first = render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalledWith(['TGEXEC'], 0, null, [], 20, []));
    expect(projects.mock.calls.map(([query]) => query)).toEqual(['', 'TGEXEC', 'SECRET']);
    first.unmount(); issues.mockClear();

    for (const saved of ['["SECRET"]', '{broken', '{"0":"KTG"}']) {
      localStorage.setItem('teamguard-projects', saved);
      const view = render(<App />);
      await waitFor(() => expect(issues).toHaveBeenCalledWith(['CLSD'], 0, null, [], 20, []));
      expect(issues.mock.calls.every(([keys]) => keys.join() === 'CLSD')).toBe(true);
      view.unmount(); issues.mockClear();
    }
  });

  it('keeps loaded issues when a later project search fails, and says when a saved project is unavailable', async () => {
    localStorage.setItem('teamguard-projects', '["KTG","SECRET"]');
    render(<App />);
    expect((await screen.findAllByText('KTG-1 live scoped test issue')).length).toBeGreaterThan(0);
    expect(screen.getByText(/Jira did not return SECRET for your account/)).toBeVisible();
    expect(screen.queryByText(/selected automatically/)).not.toBeInTheDocument();
    projects.mockResolvedValue({ ok: false, error: { code: 'JIRA_RATE_LIMITED', message: 'Search is rate limited.', retryable: true } });
    fireEvent.click(screen.getByRole('button', { name: '1 project selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search Jira' }));
    expect(await screen.findByText('Search is rate limited.')).toBeVisible();
    expect(screen.getAllByText('KTG-1 live scoped test issue').length).toBeGreaterThan(0);
    const issueCalls = issues.mock.calls.length;
    projects.mockResolvedValue(projectPage(visibleProjects));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('Search is rate limited.')).not.toBeInTheDocument());
    expect(issues.mock.calls.length).toBe(issueCalls);
  });

  it('loads and merges later authorized project-search pages', async () => {
    projects.mockReset();
    projects
      .mockResolvedValueOnce({ ok: true, data: { projects: [visibleProjects[0]], total: 52, startAt: 0, hasMore: true, nextStartAt: 50, pageLimitReached: false } })
      .mockResolvedValueOnce({ ok: true, data: { projects: [visibleProjects[0], visibleProjects[1]], total: 52, startAt: 50, hasMore: false, nextStartAt: null, pageLimitReached: false } });
    render(<App />);
    await waitFor(() => expect(projects).toHaveBeenCalledWith('', 0));
    fireEvent.click(await screen.findByRole('button', { name: '1 project selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(projects).toHaveBeenCalledWith('', 50));
    expect(screen.getByRole('checkbox', { name: 'Cloud Service Delivery (CLSD)' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'KING TeamGuard (KTG)' })).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox', { name: 'Cloud Service Delivery (CLSD)' })).toHaveLength(1);
  });

  it('keeps the five-project selection limit', async () => {
    const additional = ['AUX', 'OPS', 'WEB'].map((key, index) => ({ id: `extra-${index}`, key, name: `${key} Workspace`, projectTypeKey: 'software', avatarUrl: null }));
    projects.mockResolvedValueOnce(projectPage([...visibleProjects, ...additional]));
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '1 project selected' }));
    for (const projectName of ['KING TeamGuard (KTG)', 'Customer Experience (CX)', 'AUX Workspace (AUX)', 'OPS Workspace (OPS)']) {
      fireEvent.click(screen.getByRole('checkbox', { name: projectName }));
    }
    expect(screen.getByRole('button', { name: '5 projects selected' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'WEB Workspace (WEB)' })).toBeDisabled();
  });

  it('shows distinct empty and failed project discovery states', async () => {
    projects.mockResolvedValueOnce(projectPage([]));
    const emptyView = render(<App />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Choose projects' }))[0]);
    expect(screen.getByText('No visible projects were returned for your Jira account.')).toBeInTheDocument();
    expect(document.querySelector('.project-options input[type="checkbox"]')).toBeNull();
    emptyView.unmount();

    projects.mockReset();
    projects.mockResolvedValue({ ok: false, error: { code: 'JIRA_ACCESS_DENIED', message: 'Jira did not authorize this request.', retryable: false } });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Jira did not authorize this request.');
    fireEvent.click(screen.getByRole('button', { name: 'Choose projects' }));
    expect(screen.getByText('Project discovery failed. Retry or check your Jira access.')).toBeInTheDocument();
  });

  it('keeps a failed Jira issue request unavailable instead of presenting zero issues', async () => {
    projects.mockResolvedValue(projectPage([visibleProjects[0]]));
    issues.mockResolvedValue({ ok: false, error: { code: 'JIRA_REQUEST_FAILED', message: 'Jira could not complete the issue retrieval request.', retryable: true } });

    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Jira could not complete the issue retrieval request.');
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.getByText(/no zero-result metrics are shown/i)).toBeInTheDocument();
    expect(screen.getByText(/Issue retrieval failed/)).toBeInTheDocument();
    expect(screen.queryByText('0 issues on page 1')).not.toBeInTheDocument();
  });

  it('shows governance as capability-disabled and does not imply a queue or live execution', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Governance & Execution' }));
    expect(await screen.findByText('Live execution disabled')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Administrator controlled workflow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run live storage self-check' })).toBeInTheDocument();
    expect(screen.getByText('Jira write permission')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Decision DNA & Trust Center' }));
    expect(screen.getByText(/integrity digests, not digital signatures/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Execution disabled' })).toBeInTheDocument();
  });

  it('mounts only the selected workspace, keeps lab inputs across navigation and restores the workspace', async () => {
    const view = render(<App />);
    await screen.findAllByText('CLSD-1 live scoped test issue');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Executive Command Center');
    expect(screen.queryByRole('region', { name: 'Schedule and dependency analysis' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Administrator controlled workflow' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Decision Lab' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(document.title).toBe('Decision Lab · TeamGuard AI');
    expect(screen.queryByText('Signals worth a closer look')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Simulation seed' }), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Governance & Execution' }));
    expect(screen.queryByRole('spinbutton', { name: 'Simulation seed' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Decision Lab' }));
    expect(screen.getByRole('spinbutton', { name: 'Simulation seed' })).toHaveValue(42);

    view.unmount();
    render(<App />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Decision Lab');
    expect(screen.getByRole('button', { name: 'Decision Lab' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('build-id')).toHaveTextContent(/^Build [0-9a-f]+|Build unknown$/);
  });

  it('renders resolver analysis measurements and allows critical-path and blast-radius inspection', async () => {
    const liveAnalysis = {
      schemaVersion: '1.0.0', algorithmVersion: 'king-quant-3a.1.0.0', state: 'complete', capturedAt: '2026-12-12T09:00:00.000Z',
      retrieval: { state: 'complete', issueCount: 2, pageCount: 1, warning: null }, inputHash: 'a'.repeat(64),
      graph: { nodeCount: 2, edgeCount: 1, unrelatedLinkCount: 0, externalDependencyCount: 0, missingNodes: [], cycleComponents: [], topologicalOrder: ['CLSD-1', 'CLSD-2'], blastRadiusByIssue: { 'CLSD-1': { upstream: 0, downstream: 1 }, 'CLSD-2': { upstream: 1, downstream: 0 } } },
      cpm: { state: 'computed', inputHash: 'a'.repeat(64), algorithmVersion: 'king-quant-3a.1.0.0', projectDurationDays: 3, deadlineMet: null, criticalPath: ['CLSD-1', 'CLSD-2'], nodeTimings: [{ issueKey: 'CLSD-1', earliestStartDays: 0, earliestFinishDays: 1, latestStartDays: 0, latestFinishDays: 1, slackDays: 0, critical: true }, { issueKey: 'CLSD-2', earliestStartDays: 1, earliestFinishDays: 3, latestStartDays: 1, latestFinishDays: 3, slackDays: 0, critical: true }] },
      monteCarlo: { state: 'computed', inputHash: 'a'.repeat(64), resultHash: 'b'.repeat(64), algorithmVersion: 'king-quant-3a.1.0.0', seed: 314159, runCount: 1000, completionDays: { p50Days: 2.5, p80Days: 3, p95Days: 3 }, deadlineSuccessProbability: 0.8, validationIssues: [] },
      validationIssues: [], evidence: { issues: [{ id: '1', key: 'CLSD-1', projectKey: 'CLSD', summary: 'Live issue one', estimateSeconds: 28800, durationSource: 'jira-original-estimate', durationDays: { optimisticDays: 1, mostLikelyDays: 1, pessimisticDays: 1 }, durationAssumptionId: 'jira-original-estimate:CLSD-1' }, { id: '2', key: 'CLSD-2', projectKey: 'CLSD', summary: 'Live issue two', estimateSeconds: 57600, durationSource: 'jira-original-estimate', durationDays: { optimisticDays: 2, mostLikelyDays: 2, pessimisticDays: 2 }, durationAssumptionId: 'jira-original-estimate:CLSD-2' }], dependencies: [{ predecessor: 'CLSD-1', successor: 'CLSD-2', relation: 'blocks', source: 'jira-issue-link', assumptionId: null }], durationAssumptions: [], deadline: null, calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar', durationConversion: 'Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar', percentileMethod: 'nearest-rank: sorted[ceil(p*n)-1]' }, engineLatencyMs: 4.25,
    };
    analyze.mockResolvedValue({ ok: true, data: liveAnalysis });
    render(<DecisionLab projectKeys={['CLSD']} live />);
    fireEvent.click(screen.getByRole('button', { name: 'Run quantitative analysis' }));
    await waitFor(() => expect(analyze).toHaveBeenCalledWith(['CLSD'], 314159, null, []));
    expect(await screen.findByText('4.25 ms')).toBeInTheDocument();
    expect(screen.getByText('1000')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /P50 2.50/ })).toBeInTheDocument();
    const firstNode = screen.getByRole('button', { name: /CLSD-1, critical path/ });
    fireEvent.click(firstNode);
    expect(firstNode).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/CLSD-1: 0 upstream · 1 downstream/)).toBeInTheDocument();
  });

  it('submits explicit unsaved per-issue duration assumptions when Jira estimate evidence is missing', async () => {
    const missingEstimate = {
      schemaVersion: '1.0.0', algorithmVersion: 'king-quant-3b.1.0.0', state: 'insufficient-evidence', capturedAt: '2026-12-12T09:00:00.000Z',
      retrieval: { state: 'complete', issueCount: 1, pageCount: 1, warning: null }, inputHash: 'c'.repeat(64),
      graph: { nodeCount: 1, edgeCount: 0, unrelatedLinkCount: 0, externalDependencyCount: 0, missingNodes: [], cycleComponents: [], topologicalOrder: ['CLSD-7'], blastRadiusByIssue: { 'CLSD-7': { upstream: 0, downstream: 0 } } },
      cpm: null, monteCarlo: null, validationIssues: [{ code: 'MISSING_DURATION', issueKeys: ['CLSD-7'], message: 'No duration evidence or user assumption exists for CLSD-7.' }],
      evidence: { issues: [{ id: '7', key: 'CLSD-7', projectKey: 'CLSD', summary: 'Unestimated issue', estimateSeconds: null, durationSource: 'missing', durationDays: null, durationAssumptionId: null }], dependencies: [], durationAssumptions: [], deadline: null, calendar: 'UTC business days, Monday-Friday, 8 hours per day; no holiday calendar', durationConversion: 'Jira original estimate seconds ÷ 28,800 = business days; effort is treated as elapsed task duration without a resource calendar', percentileMethod: 'nearest-rank: sorted[ceil(p*n)-1]' }, engineLatencyMs: 2,
    };
    analyze.mockResolvedValue({ ok: true, data: missingEstimate });
    render(<DecisionLab projectKeys={['CLSD']} live />);
    const runButton = screen.getByRole('button', { name: 'Run quantitative analysis' });
    fireEvent.click(runButton);
    expect(await screen.findByText(/Provide explicit duration assumptions for 1 missing estimate/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Override CLSD-7 duration' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'CLSD-7 optimistic duration in business days' }), { target: { value: '1' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'CLSD-7 likely duration in business days' }), { target: { value: '2' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'CLSD-7 pessimistic duration in business days' }), { target: { value: '4' } });
    fireEvent.click(runButton);
    await waitFor(() => expect(analyze).toHaveBeenLastCalledWith(['CLSD'], 314159, null, [{ issueKey: 'CLSD-7', optimisticDays: 1, mostLikelyDays: 2, pessimisticDays: 4 }]));
  });
});

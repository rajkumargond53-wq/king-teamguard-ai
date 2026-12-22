import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Project } from '../types';

const { projects, issues, analyze, governanceCapabilities, scenario } = vi.hoisted(() => ({ projects: vi.fn(), issues: vi.fn(), analyze: vi.fn(), governanceCapabilities: vi.fn(), scenario: vi.fn() }));
vi.mock('../lib/api', () => ({ jiraApi: { projects, issues, analyze, governanceCapabilities, scenario } }));

import App from '../jira-admin-page/App';

const visible: Project[] = [{ id: '1', key: 'CLSD', name: 'Cloud Service Delivery', projectTypeKey: 'software', avatarUrl: null }];

describe('Judge Experience in the dashboard', () => {
  beforeEach(() => {
    for (const mock of [projects, issues, analyze, governanceCapabilities, scenario]) mock.mockReset();
    governanceCapabilities.mockResolvedValue({ ok: true, data: { liveExecutionEnabled: false, writeScopeActive: false, durableStorageEnabled: false, rollbackEnabled: false, blockers: [] } });
    projects.mockResolvedValue({ ok: true, data: { projects: visible, total: 1, startAt: 0, hasMore: false, nextStartAt: null, pageLimitReached: false } });
    issues.mockResolvedValue({ ok: true, data: { issues: [], pageIndex: 0, pageSize: 20, retrievalState: 'empty', hasMore: false, nextPageToken: null, paginationWarning: null } });
    analyze.mockResolvedValue({ ok: false, error: { code: 'TEST', message: 'Not needed for this test.', retryable: false } });
    scenario.mockResolvedValue({ ok: false, error: { code: 'TEST', message: 'Scenario unavailable in this test.', retryable: false } });
  });
  afterEach(() => { cleanup(); localStorage.clear(); });

  it('opens from the top bar in the sandbox, closes to a dock and reopens', async () => {
    render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Open the 3-minute Judge Experience' }));
    const drawer = screen.getByRole('dialog', { name: 'Judge Experience' });
    expect(within(drawer).getByRole('radio', { name: /Synthetic sandbox/ })).toBeChecked();
    expect(within(drawer).getByText('LIVE JIRA DATA')).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Run it: One-click verdict' })).toBeEnabled();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Judge Experience' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open the Judge Experience: 0 of 7 steps/ }));
    expect(screen.getByRole('dialog', { name: 'Judge Experience' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'End evaluation' }));
    expect(screen.queryByRole('button', { name: /Open the Judge Experience:/ })).not.toBeInTheDocument();
    expect(analyze).not.toHaveBeenCalled();
  });

  it('starts the sandbox in one click from the welcome card and keeps the drawer open', async () => {
    render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Start the 3-minute evaluation' }));
    expect(screen.getByRole('dialog', { name: 'Judge Experience' })).toBeInTheDocument();
    await waitFor(() => expect(scenario).toHaveBeenCalledTimes(1));
    // The resolver refused here, so nothing is credited and the step can be run again.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run it: One-click verdict' })).toBeInTheDocument());
    expect(screen.getByText('0 / 7')).toBeInTheDocument();
    expect(screen.getByText(/No result yet/)).toBeInTheDocument();
  });

  it('runs the live forecast through the existing analysis call in live mode', async () => {
    render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Open the 3-minute Judge Experience' }));
    fireEvent.click(screen.getByRole('radio', { name: /Live Jira/ }));
    expect(screen.getByRole('radio', { name: /Live Jira/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Run it: One-click verdict' }));
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    expect(analyze.mock.calls[0][0]).toEqual(['CLSD']);
    expect(scenario).not.toHaveBeenCalled();
  });

  it('is listed in the command palette', async () => {
    render(<App />);
    await waitFor(() => expect(issues).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Command palette' }));
    fireEvent.click(await screen.findByRole('option', { name: /Judge Experience: 3-minute evaluation/ }));
    expect(await screen.findByRole('dialog', { name: 'Judge Experience' })).toBeInTheDocument();
  });
});

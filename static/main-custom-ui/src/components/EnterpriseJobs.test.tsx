import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  jobActivation: vi.fn(), currentJob: vi.fn(), startJob: vi.fn(), advanceJob: vi.fn(), jobStatus: vi.fn(), cancelJob: vi.fn(), deleteJob: vi.fn(), jobResult: vi.fn(), jobStorage: vi.fn(),
}));
vi.mock('../lib/api', () => ({ jiraApi: api }));
import { EnterpriseJobs, parseSelection, withheldReason } from './EnterpriseJobs';

const ON = { ok: true, data: { enabled: true, siteLimit: 1, deadlineMinutes: 15, maxIssues: 2000, engineNodeLimit: 1000 } };
const JOB = 'a'.repeat(64);
const summary = (state: string, pagesDone: number, issueCount: number) => ({ ok: true, data: { jobId: JOB, state, pagesDone, issueCount, failure: null } });
const status = (state: string, gaps: object | null = null) => ({ ok: true, data: { state, pagesDone: 3, issueCount: 250, failure: null, gaps, snapshotDigest: 'b'.repeat(64), recoveries: 0, projectKeys: ['FAC'], keyRange: null, createdAt: 0, deadlineAt: 1, resultBytes: 150_000, completedAt: 1, sealedAt: 1 } });
const NO_GAPS = { retrieval: null, unresolvedEndpoints: [], duplicateIssues: 0, externalBlockers: [] };

describe('background analysis panel', () => {
  beforeEach(() => { for (const fn of Object.values(api)) fn.mockReset(); api.currentJob.mockResolvedValue({ ok: true, data: null }); localStorage.clear(); });
  afterEach(cleanup);

  it('offers nothing when the server says jobs are off, and calls nothing else', async () => {
    api.jobActivation.mockResolvedValue({ ok: true, data: { ...ON.data, enabled: false } });
    render(<EnterpriseJobs />);
    await screen.findByTestId('jobs-off');
    expect(screen.queryByRole('button', { name: 'Start background analysis' })).toBeNull();
    expect(api.currentJob).not.toHaveBeenCalled(); expect(api.startJob).not.toHaveBeenCalled();
  });

  it('treats an unreadable activation as off', async () => {
    api.jobActivation.mockResolvedValue({ ok: false, error: { code: 'NOT_FOUND', message: 'x', retryable: false } });
    render(<EnterpriseJobs />);
    await screen.findByTestId('jobs-unavailable'); expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reads pages one at a time, follows the worker, shows a complete forecast, and deletes the job', async () => {
    api.jobActivation.mockResolvedValue(ON);
    api.startJob.mockResolvedValue(summary('acquiring', 0, 0));
    let open = 0; let most = 0; let page = 0;
    api.advanceJob.mockImplementation(async () => { most = Math.max(most, ++open); await Promise.resolve(); open -= 1; page += 1; return summary(page < 3 ? 'acquiring' : 'sealed', page, page * 100); });
    api.jobStatus.mockResolvedValueOnce(status('sealed')).mockResolvedValue(status('complete', NO_GAPS));
    api.jobResult.mockResolvedValue({ ok: true, data: { state: 'complete', issueCount: 250, gaps: NO_GAPS, snapshotDigest: 'b'.repeat(64), resultDigest: 'c'.repeat(64), revalidated: true, result: { state: 'complete', cpm: { projectDurationDays: 12, criticalPath: ['FAC-1', 'FAC-2'] }, monteCarlo: { completionDays: { p50Days: 13, p80Days: 14.5, p95Days: 16 } } } } });
    api.deleteJob.mockResolvedValue({ ok: true, data: { jobId: JOB, deleted: true } });
    render(<EnterpriseJobs pollMs={1} />);
    fireEvent.change(await screen.findByLabelText('Projects'), { target: { value: 'fac' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start background analysis' }));
    await screen.findByRole('button', { name: 'Show result' });
    expect(api.startJob).toHaveBeenCalledWith(['FAC'], expect.stringMatching(/^job-/), null);
    expect(api.advanceJob).toHaveBeenCalledTimes(3); expect(most).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Check again (recompute)' }));
    expect((await screen.findByTestId('job-result')).textContent).toContain('P50 13.00 days · P80 14.50 days · P95 16.00 days · CPM 12.00 days');
    expect(api.jobResult).toHaveBeenCalledWith(JOB, true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete job and its data' }));
    await screen.findByText('The job and all its stored data were deleted.');
    expect(localStorage.length).toBe(0);
  });

  it('lists gaps and gives no forecast for incomplete evidence, and withholds a result whose access was refused', async () => {
    api.jobActivation.mockResolvedValue(ON);
    api.startJob.mockResolvedValue(summary('acquiring', 0, 0)); api.advanceJob.mockResolvedValue(summary('sealed', 1, 20));
    const gaps = { retrieval: null, unresolvedEndpoints: ['ITS-1500'], duplicateIssues: 0, externalBlockers: ['OPS-9'] };
    api.jobStatus.mockResolvedValue(status('partial', gaps));
    api.jobResult.mockResolvedValueOnce({ ok: true, data: { state: 'partial', result: null, gaps, issueCount: 20, snapshotDigest: null, revalidated: false } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'RESULT_ACCESS_DENIED', message: 'You can no longer browse every project in this result, so it is not shown.', retryable: false } });
    render(<EnterpriseJobs pollMs={1} />);
    fireEvent.change(await screen.findByLabelText('Projects'), { target: { value: 'ITS' } });
    fireEvent.change(screen.getByLabelText('First key'), { target: { value: 'its-1' } }); fireEvent.change(screen.getByLabelText('Last key'), { target: { value: 'its-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start background analysis' }));
    expect(api.startJob).toHaveBeenCalledWith(['ITS'], expect.any(String), { from: 'ITS-1', to: 'ITS-20' });
    fireEvent.click(await screen.findByRole('button', { name: 'Show result' }));
    const shown = await screen.findByTestId('job-gaps');
    expect(shown.textContent).toContain('ITS-1500'); expect(shown.textContent).toContain('OPS-9'); expect(screen.queryByTestId('job-result')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show result' }));
    expect((await screen.findByRole('alert')).textContent).toContain('no longer browse');
  });

  it('shows the engine verdict, not figures, when the engine withheld the forecast', async () => {
    api.jobActivation.mockResolvedValue(ON);
    api.startJob.mockResolvedValue(summary('acquiring', 0, 0)); api.advanceJob.mockResolvedValue(summary('sealed', 1, 3));
    api.jobStatus.mockResolvedValue(status('complete', NO_GAPS));
    api.jobResult.mockResolvedValue({ ok: true, data: { state: 'complete', issueCount: 3, gaps: NO_GAPS, snapshotDigest: 'b'.repeat(64), resultDigest: 'c'.repeat(64), revalidated: true,
      result: { state: 'insufficient-evidence', cpm: null, monteCarlo: null, validationIssues: [{ code: 'MISSING_DURATION', issueKeys: ['FAC-1'] }, { code: 'MISSING_DURATION', issueKeys: ['FAC-2'] }] } } });
    render(<EnterpriseJobs pollMs={1} />);
    fireEvent.change(await screen.findByLabelText('Projects'), { target: { value: 'FAC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start background analysis' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check again (recompute)' }));
    const shown = await screen.findByTestId('job-engine-withheld');
    expect(shown.textContent).toContain('No forecast: the engine reports insufficient evidence');
    expect(shown.textContent).toContain('2 issues without a Jira estimate: FAC-1, FAC-2');
    expect(screen.queryByTestId('job-result')).toBeNull();
  });

  it('resumes a running job after a reload instead of starting another, and can cancel it', async () => {
    api.jobActivation.mockResolvedValue(ON);
    api.currentJob.mockResolvedValue({ ok: true, data: { jobId: JOB, ...status('acquiring').data } });
    api.cancelJob.mockResolvedValue(summary('cancelled', 3, 250));
    render(<EnterpriseJobs />);
    await screen.findByRole('button', { name: 'Continue' });
    expect((screen.getByRole('button', { name: 'Start background analysis' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(api.cancelJob).toHaveBeenCalledWith(JOB));
    await screen.findByText('Cancelled. Its data was deleted.');
  });

  it('explains an empty selection as empty, not as missing durations', () => {
    expect(withheldReason('empty')).toContain('No issue matched'); expect(withheldReason('empty')).not.toContain('duration');
    expect(withheldReason('insufficient-evidence')).toContain('needs a duration for every issue');
    expect(withheldReason('invalid-input')).toContain('cannot be scheduled'); expect(withheldReason('other')).toContain('did not compute');
  });

  it('checks the selection before sending it', () => {
    expect(parseSelection('fac, inv', '', '')).toEqual({ projectKeys: ['FAC', 'INV'], keyRange: null });
    expect(parseSelection('ITS', 'ITS-1', 'ITS-1000')).toEqual({ projectKeys: ['ITS'], keyRange: { from: 'ITS-1', to: 'ITS-1000' } });
    for (const [p, a, b] of [['', '', ''], ['A,B,C,D,E,F', '', ''], ['FAC, INV', 'FAC-1', 'FAC-9'], ['ITS', 'FAC-1', 'FAC-9'], ['ITS', 'ITS-1', ''], ['1X', '', '']]) expect(typeof parseSelection(p, a, b)).toBe('string');
  });
});

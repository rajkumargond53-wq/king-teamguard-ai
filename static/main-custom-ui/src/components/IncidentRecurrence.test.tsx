/**
 * The incident recurrence panel: synthetic and live provenance, abstention, fail-closed reads, stale results and the
 * human-review-only recommendations. The live reader is replaced by a fake; nothing reaches Jira.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { IncidentRecurrence } from './IncidentRecurrence';
import { syntheticIncidentHistory } from '../lib/incidentHistory';

afterEach(cleanup);
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('IncidentRecurrence', () => {
  it('analyses the labelled synthetic history and never calls it Jira data', async () => {
    const onNavigate = vi.fn(); const read = vi.fn();
    render(<IncidentRecurrence source="scenario" projectKeys={['SYNTH_LAB']} onNavigate={onNavigate} read={read} />);
    expect(screen.getByText(/Nothing here comes from Jira/)).toBeTruthy();
    click(/Check the synthetic incident history/);
    const result = await screen.findByTestId('recurrence-result');
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByText(/Synthetic incidents · read-only/)).toBeTruthy();
    expect(result.textContent).toMatch(/Repeated patterns found/);
    const table = within(result).getByRole('group', { name: 'Repeated incident patterns' });
    expect(table.textContent).toMatch(/component “payments gateway”/); expect(table.textContent).toMatch(/Cause recorded in Jira/); expect(table.textContent).toMatch(/Correlation/);
    const advice = within(result).getByTestId('recurrence-recommendations');
    expect(advice.textContent).toMatch(/does not carry them out, and nothing is changed in Jira/);
    fireEvent.click(within(advice).getAllByRole('button', { name: 'Open Decision intelligence and War Room' })[0]);
    expect(onNavigate).toHaveBeenCalledWith('decision-lab', 'intelligence');
    expect(result.textContent).toMatch(/recomputed from the same incidents: identical/);
    expect(result.textContent).not.toMatch(/probabilit|chance of/i);
  });

  it('reads live incidents only on request, with the chosen projects and types, and labels them as Jira incidents', async () => {
    const read = vi.fn(async (_query: unknown, now: string) => ({ ok: true as const, input: { ...syntheticIncidentHistory(now), source: 'jira' as const } }));
    render(<IncidentRecurrence source="live" projectKeys={['OPS']} onNavigate={vi.fn()} read={read} />);
    expect(read).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Incident issue types'), { target: { value: 'Incident, Problem' } });
    click(/Check incident recurrence/);
    await screen.findByTestId('recurrence-result');
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toEqual({ projectKeys: ['OPS'], incidentTypes: ['Incident', 'Problem'], windowDays: 365 });
    expect(screen.getByText(/Jira incidents · read-only/)).toBeTruthy();
    expect(screen.getByText(/with your Jira permissions/)).toBeTruthy();
  });

  it('fails closed: a refused read shows the reason and no result', async () => {
    const read = vi.fn(async () => ({ ok: false as const, problem: 'Jira refused the read with your permissions. Nothing was concluded.' }));
    render(<IncidentRecurrence source="live" projectKeys={['OPS']} onNavigate={vi.fn()} read={read} />);
    click(/Check incident recurrence/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/refused the read/);
    expect(screen.queryByTestId('recurrence-result')).toBeNull();
  });

  it('shows an abstention instead of a level when there is too little history', async () => {
    const read = vi.fn(async (_query: unknown, now: string) => { const input = syntheticIncidentHistory(now); return { ok: true as const, input: { ...input, source: 'jira' as const, incidents: input.incidents.slice(0, 3) } }; });
    render(<IncidentRecurrence source="live" projectKeys={['OPS']} onNavigate={vi.fn()} read={read} />);
    click(/Check incident recurrence/);
    const result = await screen.findByTestId('recurrence-result');
    expect(result.textContent).toMatch(/Not enough history\..*No recurrence level is given/);
    expect(within(result).queryByRole('group', { name: 'Repeated incident patterns' })).toBeNull();
    expect(within(result).queryByTestId('recurrence-recommendations')).toBeNull();
  });

  it('R2: an unknown type is reported as unknown, never as missing history', async () => {
    const read = vi.fn(async () => ({ ok: false as const, kind: 'UNKNOWN_TYPE' as const, problem: '“NoSuchTypeXYZ” is not an issue type in OPS. Issue types there: Bug, Task. Nothing was searched or concluded.' }));
    render(<IncidentRecurrence source="live" projectKeys={['OPS']} onNavigate={vi.fn()} read={read} />);
    click(/Check incident recurrence/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/is not an issue type in OPS/);
    expect(screen.queryByTestId('recurrence-result')).toBeNull(); expect(screen.queryByTestId('recurrence-none')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Not enough history/);
  });

  it('R2: a valid type with zero incidents says no incidents were found, and names types that were not searched', async () => {
    const read = vi.fn(async (_query: unknown, now: string) => ({ ok: true as const, input: { ...syntheticIncidentHistory(now), source: 'jira' as const, incidentTypes: ['Bug'], incidents: [] },
      types: { requested: ['Incident', 'Bug'], found: ['Bug'], unknown: ['Incident'], missingIn: [] } }));
    render(<IncidentRecurrence source="live" projectKeys={['OPS']} onNavigate={vi.fn()} read={read} />);
    click(/Check incident recurrence/);
    expect((await screen.findByTestId('recurrence-none')).textContent).toMatch(/No incidents found\. Bug is a valid issue type here.*no recurrence level is given/);
    expect(screen.getByTestId('recurrence-type-notes').textContent).toMatch(/“Incident” is not an issue type in the selected projects, so it was not searched/);
    expect(screen.queryByTestId('recurrence-result')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Not enough history/);
  });

  it('hides a result once the projects change, and cannot run live without a project', async () => {
    const read = vi.fn(async (_query: unknown, now: string) => ({ ok: true as const, input: { ...syntheticIncidentHistory(now), source: 'jira' as const } }));
    const view = render(<IncidentRecurrence source="live" projectKeys={['OPS']} onNavigate={vi.fn()} read={read} />);
    click(/Check incident recurrence/); await screen.findByTestId('recurrence-result');
    view.rerender(<IncidentRecurrence source="live" projectKeys={['OPS', 'WEB']} onNavigate={vi.fn()} read={read} />);
    expect(screen.queryByTestId('recurrence-result')).toBeNull(); expect(screen.getByText(/result is hidden; check again/)).toBeTruthy();
    view.rerender(<IncidentRecurrence source="live" projectKeys={[]} onNavigate={vi.fn()} read={read} />);
    expect((screen.getByRole('button', { name: /Check incident recurrence/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

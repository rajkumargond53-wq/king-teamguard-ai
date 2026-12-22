import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { buildAdaptiveView, type AdaptiveInput, type AdaptiveRole } from './adaptive-intelligence';
import { AdaptiveIntelligencePanel } from './AdaptiveIntelligencePanel';

afterEach(() => cleanup());

const BASE_INPUT: Omit<AdaptiveInput, 'role'> = {
  immuneState: 'healthy',
  immuneReason: 'The checked forecast meets the current forecast policy.',
  recommendation: null,
  isSynthetic: false,
  recheckState: 'current',
  evidenceStatuses: [],
  hasError: false,
  errorText: null,
  busy: false,
};

describe('Adaptive Intelligence Interface — deterministic rule-based adaptation', () => {
  it('never claims generative AI inference or authorization across all roles', () => {
    const roles: AdaptiveRole[] = ['executive', 'release_manager', 'engineer', 'auditor'];
    const headlines = new Set<string>();
    for (const role of roles) {
      const view = buildAdaptiveView({ ...BASE_INPUT, role });
      expect(view.mode).toBe('DETERMINISTIC_RULES');
      expect(view.usesGenerativeAi).toBe(false);
      expect(view.presentationOnlyRoleLens).toBe(true);
      expect(view.authorizationGranted).toBe(false);
      expect(view.provenanceNote).toMatch(/not generative AI inference/i);
      expect(view.provenanceNote).toMatch(/grants no authorization/i);
      headlines.add(view.headline);
    }
    expect(headlines.size).toBe(4);
  });

  it('prioritizes risks deterministically from critical down to low', () => {
    const view = buildAdaptiveView({
      ...BASE_INPUT,
      role: 'release_manager',
      immuneState: 'evidence-invalidated',
      immuneReason: 'Digest mismatch detected.',
      isSynthetic: true,
      recheckState: 'withdrawn',
      evidenceStatuses: [
        { kind: 'release', status: 'stale', reason: 'Inputs edited.' },
        { kind: 'incident', status: 'risk', reason: 'Recent recurrence.' },
      ],
      hasError: true,
      errorText: 'Resolver failed.',
      governanceState: 'BLOCKED_CONFLICT',
    });
    expect(view.prioritizedRisks.length).toBeGreaterThanOrEqual(6);
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    for (let i = 1; i < view.prioritizedRisks.length; i++) {
      expect(rank[view.prioritizedRisks[i].severity]).toBeGreaterThanOrEqual(rank[view.prioritizedRisks[i - 1].severity]);
    }
    expect(view.prioritizedRisks[0].severity).toBe('critical');
    expect(view.prioritizedRisks.at(-1)?.id).toBe('synthetic-provenance');
    expect(view.autoExpandRisks).toBe(true);
    expect(view.autoExpandActions).toBe(true);
  });

  it('adapts progressive disclosure and contextual actions without fake Execute/Approve buttons', () => {
    const healthyExec = buildAdaptiveView({ ...BASE_INPUT, role: 'executive' });
    expect(healthyExec.autoExpandRisks).toBe(false);
    expect(healthyExec.autoExpandActions).toBe(false);
    expect(healthyExec.prioritizedRisks).toEqual([]);

    const healthyEng = buildAdaptiveView({ ...BASE_INPUT, role: 'engineer' });
    expect(healthyEng.autoExpandRisks).toBe(true);

    const risky = buildAdaptiveView({
      ...BASE_INPUT,
      role: 'release_manager',
      immuneState: 'no-safe-recommendation',
      immuneReason: 'Probability below policy threshold.',
    });
    expect(risky.contextualActions.some((a) => a.workspace === 'decision-lab')).toBe(true);
    expect(risky.contextualActions.some((a) => a.workspace === 'decision-trust')).toBe(true);
    expect(risky.contextualActions.every((a) => !/execute|approve/i.test(a.label))).toBe(true);
  });

  it('switches role lens in UI, navigates existing workspaces, and avoids role="status" collision', () => {
    const onNavigate = vi.fn();
    render(
      <AdaptiveIntelligencePanel
        defaultOpen
        input={{
          ...BASE_INPUT,
          immuneState: 'risk-detected',
          immuneReason: 'Deadline probability dropped.',
          isSynthetic: true,
        }}
        onNavigate={onNavigate}
      />,
    );
    const panel = screen.getByTestId('adaptive-intelligence-panel');
    expect(panel.querySelector('[role="status"]')).toBeNull();
    expect(screen.getByTestId('adaptive-headline').textContent).toMatch(/executive attention/i);
    expect(screen.getByTestId('adaptive-provenance').textContent).toMatch(/synthetic scenario/i);

    fireEvent.change(screen.getByLabelText('Adaptive presentation role lens'), { target: { value: 'auditor' } });
    expect(screen.getByTestId('adaptive-headline').textContent).toMatch(/Active risk flagged/i);

    fireEvent.click(screen.getByRole('button', { name: 'Open Decision Lab' }));
    expect(onNavigate).toHaveBeenCalledWith('decision-lab', 'intelligence');
  });
});

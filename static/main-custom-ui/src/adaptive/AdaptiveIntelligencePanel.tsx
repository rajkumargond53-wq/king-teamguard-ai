import { useId, useState } from 'react';
import type { WorkspaceId } from '../lib/workspaces';
import {
  ADAPTIVE_ROLE_LABELS,
  buildAdaptiveView,
  type AdaptiveInput,
  type AdaptiveRole,
} from './adaptive-intelligence';

const ROLES: readonly AdaptiveRole[] = ['executive', 'release_manager', 'engineer', 'auditor'];

/**
 * Adaptive Intelligence presentation panel inside Decision Immune.
 * - True progressive disclosure: detail content mounts only when the disclosure is opened.
 * - Reuses existing CSS classes and theme tokens (works across all themes and 390×844 mobile).
 * - Plain text only (no `role="status"` collision with DecisionImmune).
 * - Pure deterministic rule-based adaptation — never generative AI, never grants authorization.
 */
export function AdaptiveIntelligencePanel({
  input,
  onNavigate,
  defaultOpen = false,
}: {
  input: Omit<AdaptiveInput, 'role'>;
  onNavigate: (workspace: WorkspaceId, view?: string) => void;
  defaultOpen?: boolean;
}) {
  const selectId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [role, setRole] = useState<AdaptiveRole>('executive');
  const view = buildAdaptiveView({ ...input, role });

  return (
    <details
      className="help"
      data-testid="adaptive-intelligence-panel"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        Adaptive intelligence view ({ADAPTIVE_ROLE_LABELS[role]} lens · rule-based, not AI)
      </summary>
      {open && (
        <>
          <div className="receipt-actions" style={{ alignItems: 'center', marginTop: '0.5rem', marginBottom: '0.5rem' }}>
            <label htmlFor={selectId}>
              <strong>Presentation lens</strong> (no authorization):{' '}
              <select
                id={selectId}
                aria-label="Adaptive presentation role lens"
                value={role}
                onChange={(event) => setRole(event.target.value as AdaptiveRole)}
              >
                {ROLES.map((item) => (
                  <option key={item} value={item}>{ADAPTIVE_ROLE_LABELS[item]}</option>
                ))}
              </select>
            </label>
            <span className="panel-tag">Rule-based · not AI</span>
          </div>
          <p><strong data-testid="adaptive-headline">{view.headline}</strong></p>
          <p className="muted">{view.summary}</p>
          <details open={view.autoExpandRisks}>
            <summary>Prioritized risks ({view.prioritizedRisks.length})</summary>
            {view.prioritizedRisks.length === 0 ? (
              <p className="muted">No active risks flagged in the current checked state.</p>
            ) : (
              <ol className="plain-list" data-testid="adaptive-risks">
                {view.prioritizedRisks.map((risk) => (
                  <li key={risk.id}>
                    <b>[{risk.severity.toUpperCase()}]</b> {risk.title} — {risk.detail}
                  </li>
                ))}
              </ol>
            )}
          </details>
          {view.contextualActions.length > 0 && (
            <details open={view.autoExpandActions}>
              <summary>Recommended next views ({view.contextualActions.length})</summary>
              <div className="receipt-actions">
                {view.contextualActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className="button"
                    onClick={() => onNavigate(action.workspace, action.view)}
                    title={action.reason}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
              <ul className="plain-list">
                {view.contextualActions.map((action) => (
                  <li key={`${action.id}-note`} className="muted"><b>{action.label}:</b> {action.reason}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="muted" data-testid="adaptive-provenance"><small>{view.provenanceNote}</small></p>
        </>
      )}
    </details>
  );
}

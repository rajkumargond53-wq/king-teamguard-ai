export type WorkspaceId = 'command-center' | 'decision-lab' | 'governance-execution' | 'decision-trust';

export type Workspace = { id: WorkspaceId; icon: 'overview' | 'lab' | 'governance' | 'trust'; label: string; overline: string; description: string };

/** The single source for navigation, page headings and document titles. */
export const workspaces: Workspace[] = [
  { id: 'command-center', icon: 'overview', label: 'Executive Command Center', overline: 'Overview', description: 'Delivery health, forecast and the next decision for the selected projects.' },
  { id: 'decision-lab', icon: 'lab', label: 'Decision Lab', overline: 'Analysis', description: 'Model the schedule, test scenarios and compare bounded proposals.' },
  { id: 'governance-execution', icon: 'governance', label: 'Governance & Execution', overline: 'Control', description: 'Authorize, approve, execute and reverse the governed Jira annotation.' },
  { id: 'decision-trust', icon: 'trust', label: 'Decision DNA & Trust Center', overline: 'Evidence', description: 'Trace a result to its evidence, verify receipts and check the audit chain.' },
];

/** Views inside a workspace. The first one opens by default. */
export const workspaceViews: Partial<Record<WorkspaceId, Array<{ id: string; label: string }>>> = {
  'command-center': [{ id: 'overview', label: 'Overview' }, { id: 'brief', label: 'Decision brief' }],
  'decision-lab': [{ id: 'schedule', label: 'Schedule model' }, { id: 'rescue', label: 'Release Rescue' }, { id: 'policy', label: 'Policy Playground' }, { id: 'intelligence', label: 'Decision intelligence' }, { id: 'what-if', label: 'What-if' }, { id: 'history', label: 'History & accuracy' }, { id: 'cross-project', label: 'Cross-project' }],
};

const STORAGE_KEY = 'teamguard-workspace';

/** Restore the last open workspace. Unknown values fall back to the Command Center. */
export function loadWorkspace(startup: 'last' | WorkspaceId = 'last'): WorkspaceId {
  if (startup !== 'last') return startup;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return workspaces.find((workspace) => workspace.id === saved)?.id ?? 'command-center';
  } catch { return 'command-center'; }
}

export function saveWorkspace(id: WorkspaceId) {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* Navigation preference is optional. */ }
}

const SELECTION_KEY = 'teamguard-projects';

/**
 * Read the project keys the user last chose. These are untrusted hints: the
 * caller must confirm each key with Jira before selecting it. Only keys are
 * stored, never issues, analysis results, receipts or authorization.
 */
export function loadProjectSelection(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SELECTION_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const keys = saved.filter((key): key is string => typeof key === 'string' && /^[A-Z][A-Z0-9_]{0,49}$/.test(key));
    return [...new Set(keys)].slice(0, 5);
  } catch { return []; }
}

export function saveProjectSelection(keys: string[]) {
  try { localStorage.setItem(SELECTION_KEY, JSON.stringify(keys)); } catch { /* Selection preference is optional. */ }
}

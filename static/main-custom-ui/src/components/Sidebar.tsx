import { workspaces, type WorkspaceId } from '../lib/workspaces';
import { Icon, KingMark } from './Icon';

export function Sidebar({ active, collapsed, onNavigate, scenarioOpen, onToggleScenario, onOpenActivity, onOpenSettings, onOpenGuide }: { onOpenGuide: () => void; active: WorkspaceId; collapsed: boolean; onNavigate: (id: WorkspaceId) => void; scenarioOpen: boolean; onToggleScenario: (() => void) | null; onOpenActivity: () => void; onOpenSettings: () => void }) {
  return (
    <aside className="sidebar" id="workspace-sidebar">
      <div className="brand-lockup"><KingMark /><div className="brand-copy"><strong><em>KING</em> TeamGuard</strong><span>Decision intelligence</span></div></div>
      <nav className="side-nav" aria-label="Dashboard navigation">{workspaces.map((workspace) => <button
        key={workspace.id}
        type="button"
        className={`nav-item ${active === workspace.id ? 'active' : ''}`}
        aria-current={active === workspace.id ? 'page' : undefined}
        aria-label={workspace.label}
        title={collapsed ? workspace.label : undefined}
        onClick={() => onNavigate(workspace.id)}
      ><span className="nav-icon"><Icon name={workspace.icon} size={19} /></span><span className="nav-label">{workspace.label}</span></button>)}</nav>
      <div className="side-tools">
        {onToggleScenario && <button type="button" className={`nav-item ${scenarioOpen ? 'active' : ''}`} aria-label="Scenario Lab" aria-pressed={scenarioOpen} title={collapsed ? 'Scenario Lab' : undefined} onClick={onToggleScenario}><span className="nav-icon"><Icon name="scenario" size={19} /></span><span className="nav-label">Scenario Lab</span></button>}
        <button type="button" className="nav-item" aria-label="Guide" title={collapsed ? 'Guide' : undefined} onClick={onOpenGuide}><span className="nav-icon"><Icon name="guide" size={19} /></span><span className="nav-label">Guide</span></button>
        <button type="button" className="nav-item" aria-label="Activity history" title={collapsed ? 'Activity history' : undefined} onClick={onOpenActivity}><span className="nav-icon"><Icon name="activity" size={19} /></span><span className="nav-label">Activity history</span></button>
        <button type="button" className="nav-item" aria-label="Settings" title={collapsed ? 'Settings' : undefined} onClick={onOpenSettings}><span className="nav-icon"><Icon name="settings" size={19} /></span><span className="nav-label">Settings</span></button>
      </div>
    </aside>
  );
}

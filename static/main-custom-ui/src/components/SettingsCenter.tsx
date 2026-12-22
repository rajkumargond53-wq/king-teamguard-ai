import type { ReactNode } from 'react';
import type { Appearance, Preferences, PreferencesController } from '../lib/preferences';
import { workspaces } from '../lib/workspaces';
import { Choice, type Option } from './Choice';
import { Dialog } from './Dialog';
import { useFeedback } from './Feedback';

const accents: Array<[Preferences['accent'], string]> = [['indigo', 'Royal Indigo'], ['blue', 'Ocean Blue'], ['teal', 'Emerald Teal'], ['violet', 'Amethyst Violet'], ['cyan', 'Cyan'], ['graphite', 'Graphite']];
const palettes: Record<Appearance, string> = { light: 'Professional Light', dark: 'Obsidian Dark', midnight: 'Midnight Navy', contrast: 'High Contrast' };

/** A small page in the real colours of one palette. It shows no figure, so it cannot be taken for data. */
const Swatch = ({ appearance, accent }: { appearance: Appearance; accent: Preferences['accent'] }) => <span className="swatch" data-appearance={appearance} data-accent={accent} aria-hidden="true"><i className="swatch-nav"><b /><b /><b /></i><i className="swatch-page"><b /><b /><em /></i></span>;

export function SettingsCenter({ controller, rememberedProjects, onForgetProjects, onClose }: { controller: PreferencesController; rememberedProjects: string[]; onForgetProjects: () => void; onClose: () => void }) {
  const { preferences, update, reset, appearance, host } = controller;
  const { confirm, notify } = useFeedback();
  const restore = async () => {
    if (!await confirm({ title: 'Restore default settings?', body: 'Display settings return to their defaults. Remembered projects, results and authorization are not affected.', confirmLabel: 'Restore defaults' })) return;
    reset();
    notify({ tone: 'positive', title: 'Default settings restored' });
  };
  const fixed = (value: Appearance): Option<Preferences['theme']> => ({ value, label: palettes[value], preview: <Swatch appearance={value} accent={preferences.accent} /> });
  // The automatic modes preview what they resolve to now, not a generic picture.
  const modes: Option<Preferences['theme']>[] = [
    { value: 'jira', label: 'Match Jira Theme', detail: 'Default', preview: <Swatch appearance={host ?? 'light'} accent={preferences.accent} /> },
    { value: 'system', label: 'System Auto', detail: 'Follows your device', preview: <span className="swatch-pair" aria-hidden="true"><Swatch appearance="light" accent={preferences.accent} /><Swatch appearance="dark" accent={preferences.accent} /></span> },
    fixed('light'), fixed('dark'), fixed('midnight'), fixed('contrast'),
  ];
  return <Dialog title="Settings" size="studio" onClose={onClose} footer={<><button type="button" className="button" onClick={() => void restore()}>Restore defaults</button><button type="button" className="button button-primary" onClick={onClose}>Done</button></>}>
    <p className="muted">Changes apply immediately and are saved in this browser only. They never change a result, a receipt or an approval.</p>
    <section className="settings-section" aria-labelledby="settings-appearance"><h3 id="settings-appearance">Appearance</h3>
      <Choice cards label="Theme" help={`Now showing ${palettes[appearance]}.${preferences.theme === 'jira' && host === null ? ' Jira reported no theme here, so the light palette is used.' : ''}`} value={preferences.theme} options={modes} onChange={(theme) => update({ theme })} />
      <Choice label="Accent" help="Used for actions, selection and charts. Risk, warning and success colors never change." value={preferences.accent} onChange={(accent) => update({ accent })}
        options={accents.map(([value, label]) => ({ value, label, preview: <i className="accent-dot" data-appearance={appearance} data-accent={value} aria-hidden="true" /> }))} />
      <LivePreview />
    </section>
    <section className="settings-section" aria-labelledby="settings-layout"><h3 id="settings-layout">Layout and reading</h3>
      <Choice label="Density" value={preferences.density} onChange={(density) => update({ density })} options={[{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }, { value: 'spacious', label: 'Spacious' }]} />
      <Choice label="Text size" value={preferences.type} onChange={(type) => update({ type })} options={[{ value: 'small', label: 'Small' }, { value: 'standard', label: 'Standard' }, { value: 'large', label: 'Large' }]} />
      <Choice label="Sidebar" help="Adaptive uses the compact sidebar when space is limited." value={preferences.sidebar} onChange={(sidebar) => update({ sidebar })} options={[{ value: 'expanded', label: 'Expanded' }, { value: 'collapsed', label: 'Compact' }, { value: 'auto', label: 'Adaptive' }]} />
      <Choice label="Analytics view" help="Executive folds project detail away in the Command Center. Warnings and evidence limits always stay visible." value={preferences.analytics} onChange={(analytics) => update({ analytics })} options={[{ value: 'executive', label: 'Executive' }, { value: 'advanced', label: 'Advanced' }]} />
      <Choice label="Motion" help="Standard follows your device. Reduced keeps short fades. Off removes every transition." value={preferences.motion} onChange={(motion) => update({ motion })} options={[{ value: 'system', label: 'Standard' }, { value: 'reduced', label: 'Reduced' }, { value: 'off', label: 'Off' }]} />
    </section>
    <section className="settings-section" aria-labelledby="settings-behavior"><h3 id="settings-behavior">Behavior</h3>
      <label className="setting"><span><strong>Open on</strong><small>The workspace shown when TeamGuard loads.</small></span>
        <select value={preferences.startup} onChange={(event) => update({ startup: event.target.value as Preferences['startup'] })}><option value="last">Last workspace used</option>{workspaces.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>
      <Switch label="Result notifications" checked={preferences.toasts} onChange={(toasts) => update({ toasts })}>Show a short message when an action finishes. The activity history always records it.</Switch>
      <Switch label="Update What-if automatically" checked={preferences.autoWhatIf} onChange={(autoWhatIf) => update({ autoWhatIf })}>Run the simulation shortly after a change. Each run reads Jira again. Turn off to run it yourself.</Switch>
      <div className="setting"><span><strong>Remembered projects</strong><small>{rememberedProjects.length ? `${rememberedProjects.join(', ')}. Only the keys are saved, and Jira must confirm each one again.` : 'No project is remembered in this browser.'}</small></span>
        <button type="button" className="button" disabled={!rememberedProjects.length} onClick={onForgetProjects}>Forget projects</button></div>
    </section>
    <p className="panel-foot">Settings cannot change Jira permissions, approval gates or execution authorization. The server controls those.</p>
  </Dialog>;
}

/** Real components in the current settings. The words say that nothing here is a result. */
function LivePreview() {
  return <div className="live-preview" role="img" aria-label="Preview of the current theme, accent, density and text size">
    <div aria-hidden="true"><span className="section-overline">Preview</span><strong>Panel heading</strong><p>Body text in the size and spacing you chose.</p>
      <div className="preview-row"><span className="button button-primary">Action</span><span className="button">Secondary</span><span className="risk-badge risk-critical"><i />Critical</span><span className="risk-badge risk-watch"><i />Warning</span><span className="risk-badge risk-low"><i />Good</span></div></div>
  </div>;
}

function Switch({ label, checked, onChange, children }: { label: string; checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="setting"><span><strong>{label}</strong><small>{children}</small></span><input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>;
}

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';

export type Command = { id: string; group: string; label: string; hint?: string; icon: IconName; /** Extra words to search for. */ also?: string; run: () => void };

/**
 * Find a page or an action by name. Every entry calls the same function as the
 * button it stands for, so the palette can do nothing that the page cannot.
 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState(''); const [at, setAt] = useState(0); const id = useId(); const list = useRef<HTMLUListElement>(null);
  const found = useMemo(() => { const words = query.toLowerCase().split(/\s+/).filter(Boolean); return commands.filter(({ label, group, also }) => words.every((word) => `${group} ${label} ${also ?? ''}`.toLowerCase().includes(word))); }, [commands, query]);
  const active = Math.min(at, found.length - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [active, query]);
  // Close first. The command may open another dialog, which must get the focus.
  const choose = (command: Command | undefined) => { if (!command) return; onClose(); command.run(); };
  return <Dialog title="Command palette" size="palette" onClose={onClose}>
    <label className="palette-search"><Icon name="search" size={17} /><input data-autofocus role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={found.length ? `${id}-${active}` : undefined} aria-autocomplete="list" aria-label="Search pages and actions" placeholder="Search pages and actions" value={query}
      onChange={(event) => { setQuery(event.target.value); setAt(0); }}
      onKeyDown={(event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step && found.length) { event.preventDefault(); setAt((active + step + found.length) % found.length); }
        else if (event.key === 'Enter') { event.preventDefault(); choose(found[active]); }
      }} /></label>
    <ul className="palette-list" id={`${id}-list`} role="listbox" aria-label="Pages and actions" ref={list}>{found.map((command, index) => <li key={command.id} id={`${id}-${index}`} role="option" aria-selected={index === active} onMouseMove={() => setAt(index)} onClick={() => choose(command)}>
      <Icon name={command.icon} size={16} /><span>{command.label}</span><small>{command.hint ?? command.group}</small></li>)}</ul>
    <p className="palette-foot" role="status">{found.length ? `${found.length} ${found.length === 1 ? 'match' : 'matches'}. Use the arrow keys and Enter.` : 'Nothing matches. Try another word.'}</p>
  </Dialog>;
}

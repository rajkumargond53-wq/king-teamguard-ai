import { useId, type ReactNode } from 'react';

export type Option<T extends string> = { value: T; label: string; detail?: string; preview?: ReactNode };

/**
 * A group of radio buttons drawn as segments or cards. They stay native radios, so
 * arrow keys, screen readers and forced colours work without extra code.
 */
export function Choice<T extends string>({ label, help, value, options, onChange, cards = false }: { label: string; help?: string; value: T; options: Option<T>[]; onChange: (value: T) => void; cards?: boolean }) {
  const name = useId();
  return <fieldset className={`choice-group ${cards ? 'choice-cards' : ''}`} aria-describedby={help ? `${name}-help` : undefined}><legend>{label}</legend>{help && <small id={`${name}-help`}>{help}</small>}
    <div className="choices">{options.map((option) => <label key={option.value} className="choice"><input type="radio" name={name} value={option.value} aria-label={option.label} checked={option.value === value} onChange={() => onChange(option.value)} />
      {option.preview}<span>{option.label}{option.detail && <small>{option.detail}</small>}</span></label>)}</div>
  </fieldset>;
}

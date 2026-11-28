interface Props {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'password';
  placeholder?: string;
  hint?: string;
  autoComplete?: string;
  url?: boolean;
}

/** A labelled text input, with an optional explanation under it. */
export function TextField({ id, label, value, onChange, type = 'text', placeholder, hint, autoComplete, url }: Props) {
  return (
    <div className="text-field">
      <label className="field" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete ?? 'off'}
        autoCapitalize="none"
        spellCheck={false}
        inputMode={url ? 'url' : undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && (
        <div id={`${id}-hint`} className="hint">
          {hint}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import { fmt, parseTime, type Minute } from '../../domain/time';

/** Saisie d'heure en notation française (« 7h35 », « 14:20 », « 9h »), indépendante de la langue du navigateur. */
export function TimeInput(props: { value: Minute | null | undefined; onChange: (v: Minute | null) => void; label?: string; disabled?: boolean; testId?: string }) {
  const shown = props.value === null || props.value === undefined ? '' : fmt(props.value);
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(shown);
    setBad(false);
  }, [shown]);
  const commit = () => {
    const t = text.trim();
    if (!t) {
      setBad(false);
      if (props.value != null) props.onChange(null);
      return;
    }
    const v = parseTime(t);
    if (v === null) return setBad(true);
    setBad(false);
    if (v !== props.value) props.onChange(v);
    else setText(shown);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      className={`time-input${bad ? ' bad' : ''}`}
      placeholder="--h--"
      aria-label={props.label}
      aria-invalid={bad || undefined}
      title={bad ? 'Heure non reconnue (ex. 7h35)' : props.label}
      data-testid={props.testId}
      disabled={props.disabled}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

export function Dialog(props: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; testId?: string }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" data-testid={props.testId} onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`dialog ${props.wide ? 'wide' : ''}`}>
        <header>
          <h2 className="grow">{props.title}</h2>
          <button className="ghost" onClick={props.onClose} aria-label="Fermer">
            ✕
          </button>
        </header>
        {props.children}
        {props.footer && <footer>{props.footer}</footer>}
      </div>
    </div>
  );
}

export function Toasts(props: { toasts: { id: number; text: string; kind: string }[] }) {
  return (
    <div className="toast" role="status" aria-live="polite">
      {props.toasts.map((t) => (
        <div key={t.id} className={t.kind}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

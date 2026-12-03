import type { ReactNode } from 'react';
import { fmtColon, type Minute } from '../../domain/time';

export function TimeInput(props: { value: Minute | null | undefined; onChange: (v: Minute | null) => void; label?: string; disabled?: boolean; testId?: string }) {
  return (
    <input
      type="time"
      aria-label={props.label}
      data-testid={props.testId}
      disabled={props.disabled}
      value={props.value === null || props.value === undefined ? '' : fmtColon(props.value)}
      onChange={(e) => {
        const v = e.target.value;
        if (!v) return props.onChange(null);
        const [h, m] = v.split(':').map(Number);
        props.onChange(h * 60 + m);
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

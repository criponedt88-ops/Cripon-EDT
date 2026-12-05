/** Impression sur une seule page A4 : calcul de l'orientation et de l'échelle, aperçu plein écran. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Plan } from '../../domain/types';
import { Timetable } from './Timetable';

const MM = 96 / 25.4;
/** Marges de la page (mm) */
const MARGIN = 8;
const PAGES = [
  { size: 'A4 portrait', label: 'portrait', w: (210 - 2 * MARGIN) * MM, h: (297 - 2 * MARGIN) * MM },
  { size: 'A4 landscape', label: 'paysage', w: (297 - 2 * MARGIN) * MM, h: (210 - 2 * MARGIN) * MM },
];
type Page = (typeof PAGES)[number];
export interface Fit {
  page: Page;
  scale: number;
}

/**
 * Ajuste la grille (.tt-wrap, déjà en mise en page d'impression) à une page :
 * choisit l'orientation qui permet la plus grande échelle, puis élargit la grille
 * à l'échelle retenue pour occuper toute la largeur de la page.
 */
export function fitWrap(wrap: HTMLElement): Fit {
  wrap.style.zoom = '';
  const measure = (w: number) => {
    wrap.style.width = `${w}px`;
    return { h: wrap.scrollHeight, w: wrap.scrollWidth };
  };
  let best: Fit = { page: PAGES[0], scale: 0 };
  for (const page of PAGES) {
    const m = measure(page.w);
    const scale = Math.min(1, (page.h - 4) / m.h, page.w / m.w);
    if (scale > best.scale + 0.02) best = { page, scale };
  }
  let scale = best.scale;
  for (let i = 0; i < 3 && scale < 1; i++) {
    const m = measure(best.page.w / scale);
    scale = Math.min(scale, (best.page.h - 4) / m.h);
  }
  scale = Math.floor(scale * 1000) / 1000;
  wrap.style.width = `${best.page.w / scale}px`;
  wrap.style.zoom = String(scale);
  return { page: best.page, scale };
}

/** Avant l'impression : ajuste la grille de la page et fixe le format de la feuille. */
export function fitToPage(host: HTMLElement | null): void {
  const wrap = host?.querySelector<HTMLElement>('.tt-wrap');
  if (!wrap) return;
  const fit = fitWrap(wrap);
  let st = document.getElementById('print-page-style');
  if (!st) {
    st = document.createElement('style');
    st.id = 'print-page-style';
    document.head.appendChild(st);
  }
  st.textContent = `@page { size: ${fit.page.size}; margin: ${MARGIN}mm; }`;
  wrap.dataset.printScale = String(fit.scale);
  wrap.dataset.printPage = fit.page.size;
}

export function unfit(host: HTMLElement | null): void {
  const wrap = host?.querySelector<HTMLElement>('.tt-wrap');
  if (wrap) {
    wrap.style.width = '';
    wrap.style.zoom = '';
    delete wrap.dataset.printScale;
    delete wrap.dataset.printPage;
  }
  document.getElementById('print-page-style')?.remove();
}

/** Aperçu avant impression : la feuille A4 telle qu'elle sortira, en grand. */
export function PrintPreview(props: {
  plan: Plan;
  title: string;
  absentCols: Map<string, string>;
  hiddenCols: Set<string>;
  uncovered: Set<string>;
  onClose: () => void;
  onPrint: () => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [mode, setMode] = useState<'page' | 'largeur'>('page');
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });

  useLayoutEffect(() => {
    const wrap = sheetRef.current?.querySelector<HTMLElement>('.tt-wrap');
    if (wrap) setFit(fitWrap(wrap));
  }, [props.plan, props.hiddenCols]);

  useEffect(() => {
    const resize = () => setView({ w: window.innerWidth, h: window.innerHeight });
    // capture : les raccourcis de l'écran du jour (Suppr, Ctrl+Z…) ne s'appliquent pas sous l'aperçu
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('resize', resize);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', key, true);
    };
  }, [props.onClose]);

  const page = fit?.page ?? PAGES[0];
  const sheetW = page.w + 2 * MARGIN * MM;
  const sheetH = page.h + 2 * MARGIN * MM;
  const availW = view.w - 48;
  const availH = view.h - 96;
  const zoom = mode === 'page' ? Math.min(availW / sheetW, availH / sheetH) : Math.min(availW / sheetW, 2.2);

  return (
    <div className="preview-overlay noprint" role="dialog" aria-modal="true" aria-label="Aperçu avant impression" data-testid="print-preview">
      <div className="preview-bar">
        <strong>Aperçu avant impression</strong>
        {fit && (
          <span className="muted" data-testid="preview-info">
            A4 {fit.page.label} · échelle {Math.round(fit.scale * 100)} %
          </span>
        )}
        <span className="spacer" />
        <button className={mode === 'page' ? 'active' : undefined} onClick={() => setMode('page')}>
          Page entière
        </button>
        <button className={mode === 'largeur' ? 'active' : undefined} onClick={() => setMode('largeur')}>
          Pleine largeur
        </button>
        <button className="primary" onClick={props.onPrint} data-testid="preview-print">
          Imprimer
        </button>
        <button onClick={props.onClose} data-testid="preview-close">
          Fermer
        </button>
      </div>
      <div className="preview-stage">
        <div style={{ width: sheetW * zoom, height: sheetH * zoom, flex: 'none' }}>
          <div className="preview-sheet print-sheet" ref={sheetRef} style={{ width: sheetW, height: sheetH, padding: MARGIN * MM, transform: `scale(${zoom})` }}>
            <Timetable plan={props.plan} title={props.title} absentCols={props.absentCols} hiddenCols={props.hiddenCols} uncovered={props.uncovered} readOnly />
          </div>
        </div>
      </div>
    </div>
  );
}

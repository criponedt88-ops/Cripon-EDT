/** Grille de planning : fusions verticales, surlignages de mots, cases sombres, en-têtes et horaires fixes. */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { HIGHLIGHT_WEB } from '../../domain/roles';
import type { GridCell, GridRow, Plan, Run } from '../../domain/types';
import { APOURVOIR_COL } from '../../solver/assemble';

export interface TimetableProps {
  plan: Plan;
  title?: string;
  selectedId?: string | null;
  flagged?: Set<string>;
  hideAPourvoir?: boolean;
  readOnly?: boolean;
  onCellClick?: (cell: GridCell) => void;
  onCellDoubleClick?: (cell: GridCell) => void;
  onEmptyClick?: (colId: string, row: GridRow) => void;
  onValidate?: (cellId: string) => void;
  showLegend?: boolean;
  /** Cases non assurées (personne absente) : mises en évidence */
  uncovered?: Set<string>;
  /** Mention d'absence affichée sous l'en-tête des colonnes */
  absentCols?: Map<string, string>;
  /** Glisser-déposer : intervertir deux colonnes sur [start, end[ */
  onSwapRange?: (fromCol: string, toCol: string, start: number, end: number) => void;
  /** Double-clic sur un en-tête : renommer la colonne */
  onRenameColumn?: (colId: string, header: string) => void;
}

/** Plage sélectionnée dans une colonne (indices de lignes inclus). */
interface RangeSel {
  col: string;
  r0: number;
  r1: number;
}

interface DragState {
  mode: 'select' | 'drag';
  col: string;
  anchor: number;
  r0: number;
  r1: number;
  x: number;
  y: number;
  moving: boolean;
  target: string | null;
}

function runStyle(r: Run): React.CSSProperties | undefined {
  if (r.highlight && HIGHLIGHT_WEB[r.highlight]) return { background: HIGHLIGHT_WEB[r.highlight] };
  if (r.shade) {
    const s = r.shade.toUpperCase();
    if (/^(CC00FF|FF00FF|C000C0|CC66FF)$/.test(s)) return { background: 'var(--portillon)' };
    return { background: `#${s}` };
  }
  return undefined;
}

export function RunsView({ paras }: { paras: GridCell['paras'] }) {
  return (
    <>
      {paras.map((p, i) => (
        <div key={i}>
          {p.runs.map((r, k) => {
            const st = runStyle(r);
            return (
              <span key={k} className={st ? 'run-hl' : undefined} style={{ ...st, fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? 'italic' : undefined }}>
                {r.text}
              </span>
            );
          })}
        </div>
      ))}
    </>
  );
}

interface Slot {
  cell: GridCell;
  span: number;
}

export function layout(plan: Plan): { rows: GridRow[]; slots: Map<string, Map<number, Slot | 'covered'>> } {
  const rows = [...plan.rows].sort((a, b) => a.start - b.start);
  const slots = new Map<string, Map<number, Slot | 'covered'>>();
  for (const col of plan.columns) slots.set(col.id, new Map());
  for (const cell of plan.cells) {
    const m = slots.get(cell.col);
    if (!m) continue;
    let first = rows.findIndex((r) => r.start >= cell.start && r.start < cell.end);
    if (first < 0) continue;
    let last = first;
    while (last + 1 < rows.length && rows[last + 1].start < cell.end) last++;
    if (m.has(first)) {
      // collision d'affichage (ne doit pas arriver) : on décale
      while (first <= last && m.has(first)) first++;
      if (first > last) continue;
    }
    m.set(first, { cell, span: last - first + 1 });
    for (let i = first + 1; i <= last; i++) m.set(i, 'covered');
  }
  return { rows, slots };
}

export function Timetable(props: TimetableProps) {
  const { plan } = props;
  const { rows, slots } = useMemo(() => layout(plan), [plan]);
  const columns = plan.columns.filter((c) => !(props.hideAPourvoir && c.id === APOURVOIR_COL));
  // cellules horaires fusionnées (labelGroup)
  const labelSpan = useMemo(() => {
    const spans = new Map<number, number>();
    for (let i = 0; i < rows.length; i++) {
      const g = rows[i].labelGroup;
      if (g && i > 0 && rows[i - 1].labelGroup === g) {
        spans.set(i, 0);
        continue;
      }
      let n = 1;
      while (g && i + n < rows.length && rows[i + n].labelGroup === g) n++;
      spans.set(i, n);
    }
    return spans;
  }, [rows]);

  // ---- glisser-déposer et sélection d'une plage (molette maintenue)
  const dnd = !props.readOnly && !!props.onSwapRange;
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [sel, setSel] = useState<RangeSel | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const [editing, setEditing] = useState<{ col: string; value: string } | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => setSel(null), [plan]);

  const movable = (colId: string) => colId !== APOURVOIR_COL && plan.columns.some((c) => c.id === colId);

  /** Colonne et ligne sous le pointeur (une case fusionnée couvre plusieurs lignes). */
  const hit = (x: number, y: number): { col: string | null; row: number | null } => {
    const t = tableRef.current;
    if (!t) return { col: null, row: null };
    let col: string | null = null;
    for (const th of Array.from(t.querySelectorAll<HTMLElement>('thead th[data-col]'))) {
      const r = th.getBoundingClientRect();
      if (x >= r.left && x < r.right) col = th.dataset.col ?? null;
    }
    let row: number | null = null;
    const trs = Array.from(t.querySelectorAll<HTMLElement>('tbody tr'));
    trs.forEach((tr, i) => {
      const r = tr.getBoundingClientRect();
      if (y >= r.top && y < r.bottom) row = i;
    });
    if (row === null && trs.length) {
      if (y < trs[0].getBoundingClientRect().top) row = 0;
      else if (y >= trs[trs.length - 1].getBoundingClientRect().bottom) row = trs.length - 1;
    }
    return { col, row };
  };

  /** Rectangle (relatif au conteneur) d'une plage de lignes dans une colonne. */
  const rectOf = (col: string, r0: number, r1: number): React.CSSProperties | null => {
    const t = tableRef.current;
    const w = wrapRef.current;
    if (!t || !w) return null;
    const th = t.querySelector<HTMLElement>(`thead th[data-col="${CSS.escape(col)}"]`);
    const trs = t.querySelectorAll<HTMLElement>('tbody tr');
    const a = trs[Math.min(r0, r1)];
    const b = trs[Math.max(r0, r1)];
    if (!th || !a || !b) return null;
    const wr = w.getBoundingClientRect();
    const hr = th.getBoundingClientRect();
    const top = a.getBoundingClientRect().top - wr.top + w.scrollTop;
    const bottom = b.getBoundingClientRect().bottom - wr.top + w.scrollTop;
    return { left: hr.left - wr.left + w.scrollLeft, width: hr.width, top, height: bottom - top };
  };

  const update = (d: DragState | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (!dnd || editing) return;
    const h = hit(e.clientX, e.clientY);
    if (h.col === null || h.row === null || !movable(h.col)) return;
    if (e.button === 1) {
      // molette maintenue : sélection d'une partie d'un créneau
      e.preventDefault();
      update({ mode: 'select', col: h.col, anchor: h.row, r0: h.row, r1: h.row, x: e.clientX, y: e.clientY, moving: false, target: null });
      setSel({ col: h.col, r0: h.row, r1: h.row });
    } else if (e.button === 0) {
      let r0: number;
      let r1: number;
      if (sel && sel.col === h.col && h.row >= Math.min(sel.r0, sel.r1) && h.row <= Math.max(sel.r0, sel.r1)) {
        r0 = Math.min(sel.r0, sel.r1);
        r1 = Math.max(sel.r0, sel.r1);
      } else {
        const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-cell]');
        const cell = td ? plan.cells.find((c) => c.id === td.dataset.cell) : undefined;
        if (!cell || cell.dark || cell.col !== h.col) return;
        r0 = rows.findIndex((r) => r.start >= cell.start && r.start < cell.end);
        r1 = r0;
        while (r1 + 1 < rows.length && rows[r1 + 1].start < cell.end) r1++;
        if (r0 < 0) return;
      }
      update({ mode: 'drag', col: h.col, anchor: r0, r0, r1, x: e.clientX, y: e.clientY, moving: false, target: null });
    }
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const h = hit(e.clientX, e.clientY);
      if (d.mode === 'select') {
        if (h.row === null) return;
        update({ ...d, r1: h.row, moving: true });
        setSel({ col: d.col, r0: d.anchor, r1: h.row });
      } else {
        const moving = d.moving || Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 6;
        const target = moving && h.col && h.col !== d.col && movable(h.col) ? h.col : null;
        if (moving !== d.moving || target !== d.target) update({ ...d, moving, target });
      }
    };
    const up = () => {
      const d = dragRef.current;
      if (!d) return;
      update(null);
      if (d.mode === 'select') return;
      if (d.moving) {
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
      }
      if (d.moving && d.target) {
        const a = Math.min(d.r0, d.r1);
        const b = Math.max(d.r0, d.r1);
        setSel(null);
        props.onSwapRange?.(d.col, d.target, rows[a].start, rows[b].end);
      }
    };
    const scroll = () => setTick((x) => x + 1);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    wrapRef.current?.addEventListener('scroll', scroll);
    const w = wrapRef.current;
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      w?.removeEventListener('scroll', scroll);
    };
  }, [drag !== null]);

  useEffect(() => {
    if (!sel) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setSel(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [sel]);

  const clickGuard = (fn: () => void) => () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    fn();
  };

  const selRect = sel ? rectOf(sel.col, sel.r0, sel.r1) : null;
  const dropRect = drag?.mode === 'drag' && drag.moving && drag.target ? rectOf(drag.target, drag.r0, drag.r1) : null;
  const srcRect = drag?.mode === 'drag' && drag.moving ? rectOf(drag.col, drag.r0, drag.r1) : null;
  const selLabel = sel && rows[Math.min(sel.r0, sel.r1)] && rows[Math.max(sel.r0, sel.r1)] ? `${rows[Math.min(sel.r0, sel.r1)].start}-${rows[Math.max(sel.r0, sel.r1)].end}` : '';

  const commitRename = () => {
    if (!editing) return;
    const col = plan.columns.find((c) => c.id === editing.col);
    if (col && editing.value.trim() && editing.value.trim() !== col.header) props.onRenameColumn?.(editing.col, editing.value.trim());
    setEditing(null);
  };

  return (
    <div className={`tt-wrap ${drag?.moving ? 'dragging' : ''}`} data-testid="timetable" ref={wrapRef} style={{ position: 'relative' }}>
      {props.title && <div className="tt-title">{props.title}</div>}
      <table className={`tt ${dnd ? 'dnd' : ''}`} ref={tableRef} onMouseDown={onMouseDown} onAuxClick={(e) => e.button === 1 && e.preventDefault()}>
        <thead>
          <tr>
            <th className="time">Horaires</th>
            {columns.map((c) => {
              const abs = props.absentCols?.get(c.id);
              const renamable = !props.readOnly && !!props.onRenameColumn && c.id !== APOURVOIR_COL;
              return (
                <th
                  key={c.id}
                  data-col={c.id}
                  className={[c.id === APOURVOIR_COL ? 'col-apourvoir' : '', abs ? 'col-absent' : ''].join(' ').trim() || undefined}
                  title={renamable ? 'Double-cliquer pour renommer' : c.kind === 'cpe' ? 'Colonne CPE' : undefined}
                  onDoubleClick={() => renamable && setEditing({ col: c.id, value: c.header || (c.kind === 'cpe' ? 'CPE' : '') })}
                >
                  {editing?.col === c.id ? (
                    <input
                      autoFocus
                      className="th-edit"
                      value={editing.value}
                      aria-label="Nom de la colonne"
                      data-testid="rename-column"
                      onChange={(e) => setEditing({ col: c.id, value: e.target.value })}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    c.header || (c.kind === 'cpe' ? 'CPE' : '')
                  )}
                  {abs && <div className="absent-tag">{abs}</div>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={row.id} style={{ height: Math.max(18, Math.min(60, (row.end - row.start) * 1.1)) }}>
              {labelSpan.get(ri) !== 0 && (
                <td className="time" rowSpan={labelSpan.get(ri) ?? 1} title={row.note ?? (row.proposed ? 'Transition proposée à confirmer' : undefined)}>
                  {row.label}
                  {row.proposed && <span className="muted"> *</span>}
                </td>
              )}
              {columns.map((col) => {
                const s = slots.get(col.id)?.get(ri);
                if (s === 'covered') return null;
                if (!s) {
                  return (
                    <td
                      key={col.id}
                      className={`cell ${col.id === APOURVOIR_COL ? 'col-apourvoir' : ''} ${props.onEmptyClick && !props.readOnly ? 'clickable' : ''}`}
                      onClick={clickGuard(() => !props.readOnly && props.onEmptyClick?.(col.id, row))}
                    />
                  );
                }
                const c = s.cell;
                const classes = ['cell'];
                if (c.dark) classes.push('dark');
                if (c.pending) classes.push('pending');
                if (c.origin === 'filler') classes.push('filler');
                if (c.origin === 'manual') classes.push('moved');
                if (col.id === APOURVOIR_COL) classes.push('deficit', 'col-apourvoir');
                if (props.flagged?.has(c.id)) classes.push('flag');
                if (props.uncovered?.has(c.id)) classes.push('uncovered');
                if (props.selectedId === c.id) classes.push('selected');
                if (!props.readOnly && (props.onCellClick || props.onCellDoubleClick)) classes.push('clickable');
                if (dnd && !c.dark && col.id !== APOURVOIR_COL) classes.push('draggable');
                return (
                  <td
                    key={col.id}
                    rowSpan={s.span}
                    className={classes.join(' ')}
                    data-cell={c.id}
                    title={[props.uncovered?.has(c.id) ? 'Créneau non assuré (absence) : le faire glisser vers une autre personne' : '', c.reason, c.pending ? 'Modification non validée' : '', c.locked ? 'Case verrouillée' : '', c.dark ? 'Hors service / indisponible' : ''].filter(Boolean).join(' — ') || undefined}
                    onClick={clickGuard(() => !props.readOnly && props.onCellClick?.(c))}
                    onDoubleClick={() => !props.readOnly && props.onCellDoubleClick?.(c)}
                  >
                    {c.locked && <span className="lock" aria-label="verrouillée">🔒</span>}
                    {col.id === APOURVOIR_COL && <span aria-hidden>⚠ </span>}
                    <RunsView paras={c.paras} />
                    {c.pending && !props.readOnly && props.onValidate && (
                      <span className="cell-tools">
                        <button
                          title="Valider cette modification"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onValidate?.(c.id);
                          }}
                        >
                          OK
                        </button>
                      </span>
                    )}
                    {c.pending && <span className="sr-only" style={{ position: 'absolute', left: -9999 }}>(à valider)</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {selRect && !drag?.moving && <div className="range-sel" style={selRect} data-testid="range-selection" data-range={selLabel} />}
      {srcRect && <div className="drag-src" style={srcRect} />}
      {dropRect && <div className="drop-target" style={dropRect} data-testid="drop-target" />}
      {plan.notes.length > 0 && (
        <div className="notes">
          {plan.notes.map((n, i) => (
            <Fragment key={i}>
              {n}
              <br />
            </Fragment>
          ))}
        </div>
      )}
      {props.showLegend && <Legend />}
    </div>
  );
}

export function Legend() {
  const items: [string, string][] = [
    ['var(--perm)', 'Permanence'],
    ['var(--bureau)', 'Bureau'],
    ['var(--portillon)', 'Portillon / portail'],
    ['var(--repas)', 'Repas'],
    ['var(--dp)', 'Passage DP'],
    ['var(--gris)', 'Bus / réfectoire'],
    ['var(--hs)', 'Hors service'],
    ['var(--deficit)', 'Non assuré (absence)'],
  ];
  return (
    <div className="legend noprint">
      {items.map(([c, l]) => (
        <span key={l}>
          <i style={{ background: c }} />
          {l}
        </span>
      ))}
      <span>
        <i style={{ boxShadow: 'inset 3px 0 0 var(--accent)' }} />
        Créneau déplacé
      </span>
      <span className="muted">Glisser une case vers une autre personne pour intervertir · molette maintenue : sélectionner une partie</span>
    </div>
  );
}

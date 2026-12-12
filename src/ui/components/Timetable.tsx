/** Grille de planning : fusions verticales, surlignages de mots, cases sombres, en-têtes et horaires fixes. */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { HIGHLIGHT_WEB } from '../../domain/roles';
import type { GridCell, GridRow, Plan, Run } from '../../domain/types';
import { APOURVOIR_COL } from '../../solver/assemble';
import { colorSegments } from '../../domain/config';
import { usePosteMatcher, usePostes } from '../postes';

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
  /** Plages sélectionnées (molette, Maj + clic) — état tenu par la page */
  ranges?: TimeRange[];
  onRangesChange?: (ranges: TimeRange[]) => void;
  /** Glisser-déposer : intervertir chaque plage avec la colonne cible, mêmes horaires */
  onSwapRanges?: (moves: SwapMove[]) => void;
  /** Double-clic sur un en-tête : renommer la colonne */
  onRenameColumn?: (colId: string, header: string) => void;
  /** Colonnes masquées (ex. absents) */
  hiddenCols?: Set<string>;
  /** Bouton « − » dans l'en-tête d'un absent : masquer sa colonne */
  onHideColumn?: (colId: string) => void;
  /** Case vide sélectionnée (mise en évidence de son horaire) */
  emptySel?: { col: string; rowId: string } | null;
}

/** Plage horaire sélectionnée dans une colonne. */
export interface TimeRange {
  col: string;
  start: number;
  end: number;
}

export interface SwapMove {
  from: string;
  to: string;
  start: number;
  end: number;
}

interface DragState {
  mode: 'select' | 'drag';
  col: string;
  /** sélection : ligne d'ancrage et ligne courante ; plages conservées (Maj) */
  anchor: number;
  r1: number;
  base: TimeRange[];
  /** glisser : plages déplacées ; case cliquée (Maj + clic) */
  items: TimeRange[];
  cell: TimeRange | null;
  shift: boolean;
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

/** Texte d'une case : les noms de postes reçoivent la couleur définie dans Paramètres → Postes. */
export function RunsView({ paras }: { paras: GridCell['paras'] }) {
  const matcher = usePosteMatcher();
  return (
    <>
      {paras.map((p, i) => (
        <div key={i}>
          {p.runs.map((r, k) => {
            const font = { fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? 'italic' : undefined } as const;
            const segs = colorSegments(r.text, matcher);
            if (segs.length === 1 && !segs[0].color) {
              const st = runStyle(r);
              return (
                <span key={k} className={st ? 'run-hl' : undefined} style={{ ...st, ...font }}>
                  {r.text}
                </span>
              );
            }
            const st = runStyle(r);
            return (
              <Fragment key={k}>
                {segs.map((sg, j) =>
                  sg.color ? (
                    <span key={j} className="run-hl" style={{ background: sg.color, ...font }}>
                      {sg.text}
                    </span>
                  ) : (
                    <span key={j} className={st && sg.text.trim() ? 'run-hl' : undefined} style={{ ...(sg.text.trim() ? st : undefined), ...font }}>
                      {sg.text}
                    </span>
                  ),
                )}
              </Fragment>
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
  const columns = plan.columns.filter((c) => !(props.hideAPourvoir && c.id === APOURVOIR_COL) && !props.hiddenCols?.has(c.id));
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

  // ---- glisser-déposer, sélection à la molette, sélection multiple (Maj)
  const dnd = !props.readOnly && !!props.onSwapRanges;
  const ranges = props.ranges ?? [];
  const rangesRef = useRef(ranges);
  rangesRef.current = ranges;
  const setRanges = (r: TimeRange[]) => props.onRangesChange?.(r);
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const [editing, setEditing] = useState<{ col: string; value: string; replace?: boolean } | null>(null);
  const [, setTick] = useState(0);

  const movable = (colId: string) => columns.some((c) => c.id === colId);
  const rangeOfRows = (col: string, a: number, b: number): TimeRange => ({ col, start: rows[Math.min(a, b)].start, end: rows[Math.max(a, b)].end });
  const rowsOf = (r: TimeRange): [number, number] => {
    const a = rows.findIndex((x) => x.end > r.start);
    let b = a;
    while (b + 1 < rows.length && rows[b + 1].start < r.end) b++;
    return [a, b];
  };
  const contains = (r: TimeRange, col: string, row: number) => r.col === col && rows[row].start < r.end && r.start < rows[row].end;
  const cellRange = (id: string | null | undefined): TimeRange | null => {
    const c = id ? plan.cells.find((x) => x.id === id) : undefined;
    return c && !c.dark && movable(c.col) ? { col: c.col, start: c.start, end: c.end } : null;
  };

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

  /** Rectangle (relatif au conteneur) d'une plage horaire dans une colonne. */
  const rectOf = (col: string, range: TimeRange): React.CSSProperties | null => {
    const t = tableRef.current;
    const w = wrapRef.current;
    if (!t || !w) return null;
    const [r0, r1] = rowsOf(range);
    const th = t.querySelector<HTMLElement>(`thead th[data-col="${CSS.escape(col)}"]`);
    const trs = t.querySelectorAll<HTMLElement>('tbody tr');
    const a = trs[r0];
    const b = trs[r1];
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
    const base = { col: h.col, anchor: h.row, r1: h.row, x: e.clientX, y: e.clientY, moving: false, target: null, shift: e.shiftKey };
    if (e.button === 1) {
      // molette maintenue : sélection d'une partie d'un créneau (Maj : ajoutée aux plages déjà sélectionnées)
      e.preventDefault();
      const kept = e.shiftKey ? (ranges.length ? ranges : [cellRange(props.selectedId)].filter((x): x is TimeRange => !!x)) : [];
      update({ ...base, mode: 'select', base: kept, items: [], cell: null });
      setRanges([...kept, rangeOfRows(h.col, h.row, h.row)]);
    } else if (e.button === 0) {
      if (e.shiftKey) e.preventDefault(); // pas de sélection de texte
      const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-cell]');
      const cell = td ? cellRange(td.dataset.cell) : null;
      const within = ranges.some((r) => contains(r, h.col!, h.row!));
      const items = within ? ranges : cell && cell.col === h.col ? [cell] : [];
      if (!items.length && !e.shiftKey) return;
      update({ ...base, mode: 'drag', base: [], items, cell: cell && cell.col === h.col ? cell : null });
    }
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const h = hit(e.clientX, e.clientY);
      if (d.mode === 'select') {
        if (h.row === null || h.row === d.r1) return;
        update({ ...d, r1: h.row, moving: true });
        setRanges([...d.base, rangeOfRows(d.col, d.anchor, h.row)]);
      } else {
        if (!d.items.length) return;
        const moving = d.moving || Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 6;
        const target = moving && h.col && movable(h.col) && d.items.some((i) => i.col !== h.col) ? h.col : null;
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
        if (d.target) {
          const to = d.target;
          props.onSwapRanges?.(d.items.filter((i) => i.col !== to).map((i) => ({ from: i.col, to, start: i.start, end: i.end })));
        }
        return;
      }
      if (d.shift) {
        // Maj + clic : ajoute ou retire le bloc de la sélection
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
        if (!d.cell) return;
        const c = d.cell;
        const current = rangesRef.current.length ? rangesRef.current : [cellRange(props.selectedId)].filter((x): x is TimeRange => !!x && !(x.col === c.col && x.start === c.start && x.end === c.end));
        const overlapping = current.filter((r) => r.col === c.col && r.start < c.end && c.start < r.end);
        setRanges(overlapping.length ? current.filter((r) => !overlapping.includes(r)) : [...current, c]);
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

  const clickGuard = (fn: () => void) => () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    fn();
  };

  const dragging = drag?.mode === 'drag' && drag.moving;

  // horaires de la sélection : surlignés dans la colonne de gauche
  const selRows = new Set<number>();
  const markRows = (r: TimeRange | null) => {
    if (!r) return;
    const [a, b] = rowsOf(r);
    if (a < 0) return;
    for (let i = a; i <= b; i++) selRows.add(i);
  };
  const selCell = props.selectedId ? plan.cells.find((x) => x.id === props.selectedId) : undefined;
  if (selCell) markRows({ col: selCell.col, start: selCell.start, end: selCell.end });
  ranges.forEach(markRows);
  if (dragging) drag.items.forEach(markRows);
  if (props.emptySel) {
    const i = rows.findIndex((r) => r.id === props.emptySel!.rowId);
    if (i >= 0) selRows.add(i);
  }
  const timeSelected = (ri: number) => {
    const n = labelSpan.get(ri) ?? 1;
    for (let i = ri; i < ri + Math.max(1, n); i++) if (selRows.has(i)) return true;
    return false;
  };
  const fmtR = (r: TimeRange) => `${r.start}-${r.end}`;

  const commitRename = () => {
    if (!editing) return;
    const col = plan.columns.find((c) => c.id === editing.col);
    if (col && editing.value.trim() && editing.value.trim() !== col.header) props.onRenameColumn?.(editing.col, editing.value.trim());
    setEditing(null);
  };

  return (
    <div className={`tt-wrap ${dragging ? 'dragging' : ''}`} data-testid="timetable" ref={wrapRef} style={{ position: 'relative' }}>
      {props.title && <div className="tt-title">{props.title}</div>}
      <table
        className={`tt ${dnd ? 'dnd' : ''}`}
        ref={tableRef}
        onMouseDown={onMouseDown}
        onAuxClick={(e) => e.button === 1 && e.preventDefault()}
        style={{ '--tt-fs': `${columns.length >= 9 ? 10.5 : columns.length >= 7 ? 11.5 : 12.5}px` } as React.CSSProperties}
      >
        <colgroup>
          <col className="time-col" />
          {columns.map((c) => (
            <col key={c.id} />
          ))}
        </colgroup>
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
                      placeholder={editing.replace ? 'Nom du remplaçant' : undefined}
                      aria-label={editing.replace ? 'Nom du remplaçant' : 'Nom de la colonne'}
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
                  {abs === 'absent(e)' && renamable && editing?.col !== c.id && (
                    <button
                      className="replace-btn noprint"
                      data-testid="replace-column"
                      title="Indiquer le nom du remplaçant : ses créneaux seront assurés"
                      onMouseDown={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing({ col: c.id, value: '', replace: true });
                      }}
                    >
                      Remplacer
                    </button>
                  )}
                  {abs && props.onHideColumn && editing?.col !== c.id && (
                    <button
                      className="hide-col-btn noprint"
                      data-testid="hide-column"
                      aria-label={`Masquer la colonne de ${c.header || 'CPE'}`}
                      title="Masquer cette colonne (personne absente)"
                      onMouseDown={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onHideColumn?.(c.id);
                      }}
                    >
                      −
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={row.id} style={{ height: Math.max(18, Math.min(60, (row.end - row.start) * 1.1)) }}>
              {labelSpan.get(ri) !== 0 && (
                <td className={`time ${timeSelected(ri) ? 'time-sel' : ''}`} rowSpan={labelSpan.get(ri) ?? 1} title={row.note ?? (row.proposed ? 'Transition proposée à confirmer' : undefined)}>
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
                      className={`cell ${col.id === APOURVOIR_COL ? 'col-apourvoir' : ''} ${props.onEmptyClick && !props.readOnly ? 'clickable' : ''} ${props.emptySel?.col === col.id && props.emptySel.rowId === row.id ? 'selected' : ''}`}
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
                if (col.id === APOURVOIR_COL) classes.push('col-apourvoir');
                if (props.flagged?.has(c.id)) classes.push('flag');
                if (props.uncovered?.has(c.id)) classes.push('uncovered');
                if (props.selectedId === c.id) classes.push('selected');
                if (!props.readOnly && (props.onCellClick || props.onCellDoubleClick)) classes.push('clickable');
                if (dnd && !c.dark) classes.push('draggable');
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
      {!dragging &&
        ranges.map((r, k) => {
          const st = rectOf(r.col, r);
          return st && <div key={`s${k}`} className="range-sel" style={st} data-testid="range-selection" data-range={fmtR(r)} />;
        })}
      {dragging &&
        drag.items.map((r, k) => {
          const st = rectOf(r.col, r);
          return st && <div key={`d${k}`} className="drag-src" style={st} />;
        })}
      {dragging &&
        drag.target &&
        drag.items
          .filter((r) => r.col !== drag.target)
          .map((r, k) => {
            const st = rectOf(drag.target!, r);
            return st && <div key={`t${k}`} className="drop-target" style={st} data-testid="drop-target" />;
          })}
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
  const postes = usePostes();
  const items: [string, string][] = [
    ...postes.filter((p) => p.color).map((p): [string, string] => [p.color, p.label]),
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
      <span className="muted">Glisser une case vers une autre personne pour intervertir · molette maintenue : sélectionner une partie · Maj : plusieurs blocs · Suppr : vider</span>
    </div>
  );
}

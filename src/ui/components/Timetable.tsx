/** Grille de planning : fusions verticales, surlignages de mots, cases sombres, en-têtes et horaires fixes. */
import { Fragment, useMemo } from 'react';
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

  return (
    <div className="tt-wrap" data-testid="timetable">
      {props.title && <div className="tt-title">{props.title}</div>}
      <table className="tt">
        <thead>
          <tr>
            <th className="time">Horaires</th>
            {columns.map((c) => (
              <th key={c.id} className={c.id === APOURVOIR_COL ? 'col-apourvoir' : undefined} title={c.kind === 'cpe' ? 'Colonne CPE' : undefined}>
                {c.header || (c.kind === 'cpe' ? 'CPE' : '')}
              </th>
            ))}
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
                      onClick={() => !props.readOnly && props.onEmptyClick?.(col.id, row)}
                    />
                  );
                }
                const c = s.cell;
                const classes = ['cell'];
                if (c.dark) classes.push('dark');
                if (c.pending) classes.push('pending');
                if (c.origin === 'filler') classes.push('filler');
                if (col.id === APOURVOIR_COL) classes.push('deficit', 'col-apourvoir');
                if (props.flagged?.has(c.id)) classes.push('flag');
                if (props.selectedId === c.id) classes.push('selected');
                if (!props.readOnly && (props.onCellClick || props.onCellDoubleClick)) classes.push('clickable');
                return (
                  <td
                    key={col.id}
                    rowSpan={s.span}
                    className={classes.join(' ')}
                    data-cell={c.id}
                    title={[c.reason, c.pending ? 'Modification non validée' : '', c.locked ? 'Case verrouillée' : '', c.dark ? 'Hors service / indisponible' : ''].filter(Boolean).join(' — ') || undefined}
                    onClick={() => !props.readOnly && props.onCellClick?.(c)}
                    onDoubleClick={() => !props.readOnly && props.onCellDoubleClick?.(c)}
                  >
                    {c.locked && <span className="lock" aria-label="verrouillée">🔒</span>}
                    {col.id === APOURVOIR_COL && <span aria-hidden>⚠ </span>}
                    <RunsView paras={c.paras} />
                    {c.pending && !props.readOnly && props.onValidate && (
                      <span className="cell-tools">
                        <button
                          title="Valider cette modification"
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
    ['var(--deficit)', 'À pourvoir'],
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
        <i style={{ boxShadow: 'inset 0 0 0 2px var(--amber)' }} />
        Modification non validée (bouton OK)
      </span>
      <span>🔒 verrouillée</span>
    </div>
  );
}

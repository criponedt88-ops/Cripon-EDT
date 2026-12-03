/** Éditeur de modèle hebdomadaire : mêmes opérations que l'écran du jour, enregistrement en nouvelle version. */
import { useState } from 'react';
import * as E from '../../domain/edit';
import { fmtRange, parseRange, WEEKDAY_LABEL } from '../../domain/time';
import { uid } from '../../domain/text';
import type { DayTemplate, GridRow, Para, Person } from '../../domain/types';
import { CellEditor, type EditAction } from './CellEditor';
import { Timetable } from './Timetable';
import { Dialog } from './widgets';

export function TemplateEditor(props: { template: DayTemplate; people: Person[]; onClose: () => void; onSave: (t: DayTemplate) => Promise<void> }) {
  const [hist, setHist] = useState(() => E.historyInit(props.template.plan));
  const [sel, setSel] = useState<string | null>(null);
  const [empty, setEmpty] = useState<{ col: string; row: GridRow } | null>(null);
  const [clip, setClip] = useState<Para[] | null>(null);
  const [swap, setSwap] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [newRow, setNewRow] = useState('');
  const [newCol, setNewCol] = useState('');
  const plan = hist.present;
  const cell = plan.cells.find((c) => c.id === sel) ?? null;

  const apply = (fn: (p: typeof plan) => typeof plan, label: string) => {
    try {
      setErr(null);
      setHist((h) => E.historyPush(h, fn(h.present), label));
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const onAction = (a: EditAction) => {
    if (a.kind === 'add') {
      apply((p) => E.addCell(p, a.col, a.start, a.end, a.text), 'Ajout');
      setEmpty(null);
      return;
    }
    if (a.kind === 'copy') return cell && setClip(cell.paras);
    if (a.kind === 'swapMode') return setSwap(cell?.id ?? null);
    if (!cell) return;
    const id = cell.id;
    switch (a.kind) {
      case 'text':
        return apply((p) => E.setCellText(p, id, a.text), 'Texte');
      case 'times':
        return apply((p) => E.setCellTimes(p, id, a.start, a.end), 'Horaires');
      case 'validate':
        return apply((p) => E.validateCell(p, id), 'Valider');
      case 'unlock':
        return apply((p) => E.unlockCell(p, id), 'Déverrouiller');
      case 'split':
        return apply((p) => E.splitCell(p, id, a.at), 'Scinder');
      case 'mergeNext': {
        const next = plan.cells.find((x) => x.col === cell.col && x.start === cell.end);
        if (!next) return setErr('Aucune case contiguë en dessous.');
        return apply((p) => E.mergeCells(p, id, next.id), 'Fusionner');
      }
      case 'move':
        return apply((p) => E.moveCell(p, id, a.toCol), 'Déplacer');
      case 'paste':
        return clip && apply((p) => E.pasteInto(p, id, clip), 'Coller');
      case 'delete':
        setSel(null);
        return apply((p) => E.deleteCell(p, id), 'Vider');
    }
  };

  const addRow = () => {
    const r = parseRange(newRow);
    if (!r) return setErr('Plage invalide (ex. 10h15-10h30).');
    apply((p) => {
      if (p.rows.some((x) => x.start < r[1] && r[0] < x.end && !(x.start === r[0] && x.end === r[1]))) {
        // découpe des lignes existantes autour de la nouvelle plage
        const rows: GridRow[] = [];
        for (const x of p.rows) {
          if (x.end <= r[0] || x.start >= r[1]) rows.push(x);
          else {
            if (x.start < r[0]) rows.push({ ...x, id: uid('r'), end: r[0], label: fmtRange(x.start, r[0]) });
            if (x.end > r[1]) rows.push({ ...x, id: uid('r'), start: r[1], label: fmtRange(r[1], x.end) });
          }
        }
        rows.push({ id: uid('r'), label: fmtRange(r[0], r[1]), start: r[0], end: r[1] });
        return { ...p, rows: rows.sort((a, b) => a.start - b.start) };
      }
      return { ...p, rows: [...p.rows, { id: uid('r'), label: fmtRange(r[0], r[1]), start: r[0], end: r[1] }].sort((a, b) => a.start - b.start) };
    }, `Ligne ${newRow}`);
    setNewRow('');
  };

  const addCol = () => {
    const person = props.people.find((p) => p.id === newCol);
    if (!person) return;
    apply((p) => {
      const col = { id: `col_${person.id}_${uid('c')}`, header: person.name.toUpperCase(), kind: 'aed' as const, personId: person.id };
      const cpeIdx = p.columns.findIndex((c) => c.kind === 'cpe');
      const cols = [...p.columns];
      cols.splice(cpeIdx < 0 ? cols.length : cpeIdx, 0, col);
      return { ...p, columns: cols };
    }, `Colonne ${person.name}`);
    setNewCol('');
  };

  const confirmRows = () => apply((p) => ({ ...p, rows: p.rows.map((r) => ({ ...r, proposed: undefined })) }), 'Bornes confirmées');

  return (
    <Dialog
      title={`Modèle — ${WEEKDAY_LABEL[props.template.weekday]}`}
      onClose={props.onClose}
      wide
      testId="template-editor"
      footer={
        <>
          <button onClick={() => setHist((h) => E.undo(h))} disabled={!hist.past.length}>
            Annuler
          </button>
          <button onClick={() => setHist((h) => E.redo(h))} disabled={!hist.future.length}>
            Rétablir
          </button>
          <span className="spacer" />
          <button onClick={props.onClose}>Fermer</button>
          <button
            className="primary"
            onClick={() =>
              props.onSave({ ...props.template, plan: { ...plan, cells: plan.cells.map((c) => ({ ...c, pending: undefined, locked: undefined, origin: 'reference' as const })) }, source: { ...props.template.source, importedAt: new Date().toISOString() } })
            }
          >
            Enregistrer (nouvelle version)
          </button>
        </>
      }
    >
      {err && <div className="issue error">{err}</div>}
      <div className="row" style={{ marginBottom: 8 }}>
        <input placeholder="Nouvelle ligne : 10h15-10h30" value={newRow} onChange={(e) => setNewRow(e.target.value)} />
        <button className="small" onClick={addRow}>
          Ajouter la ligne
        </button>
        <select value={newCol} onChange={(e) => setNewCol(e.target.value)} aria-label="Nouvelle colonne">
          <option value="">Ajouter une colonne…</option>
          {props.people
            .filter((p) => p.kind === 'aed' && !plan.columns.some((c) => c.personId === p.id))
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        <button className="small" onClick={addCol} disabled={!newCol}>
          Ajouter la colonne
        </button>
        {plan.rows.some((r) => r.proposed) && (
          <button className="small" onClick={confirmRows}>
            Confirmer les bornes proposées
          </button>
        )}
      </div>
      <div className="layout-day">
        <Timetable
          plan={plan}
          title={plan.title}
          selectedId={sel}
          onCellClick={(c) => {
            if (swap && swap !== c.id) {
              const a = swap;
              setSwap(null);
              return apply((p) => E.swapCells(p, a, c.id), 'Échanger');
            }
            setSel(c.id);
            setEmpty(null);
          }}
          onEmptyClick={(col, row) => {
            setSel(null);
            setEmpty({ col, row });
          }}
        />
        <div className="panel">
          <CellEditor plan={plan} cell={cell} empty={empty} clipboard={clip} swapping={!!swap} onAction={onAction} onClose={() => { setSel(null); setEmpty(null); }} />
        </div>
      </div>
    </Dialog>
  );
}

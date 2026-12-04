import { useEffect, useState } from 'react';
import { HIGHLIGHT_WEB, paraText, parseLabel, ROLES, type RoleCode } from '../../domain/roles';
import { fmtRange, type Minute } from '../../domain/time';
import type { GridCell, GridRow, Para, Plan } from '../../domain/types';
import { APOURVOIR_COL } from '../../solver/assemble';
import { RunsView } from './Timetable';
import { TimeInput } from './widgets';

const QUICK: RoleCode[] = ['PERM', 'BUREAU', 'PORTILLON', 'PORTAIL', 'BUS', 'REPAS', 'DP', 'REFECTOIRE', 'COUR', 'TOILETTES', 'RANG_INF', 'RANG_VS', 'COULOIR_A', 'COULOIR_B', 'AIDE_BUREAU', 'GESTION'];

export type EditAction =
  | { kind: 'text'; text: string }
  | { kind: 'times'; start: Minute; end: Minute }
  | { kind: 'validate' }
  | { kind: 'unlock' }
  | { kind: 'split'; at: Minute }
  | { kind: 'mergeNext' }
  | { kind: 'move'; toCol: string }
  | { kind: 'swapMode' }
  | { kind: 'copy' }
  | { kind: 'paste' }
  | { kind: 'delete' }
  | { kind: 'add'; col: string; start: Minute; end: Minute; text: string };

export function RoleChips({ text }: { text: string }) {
  const parsed = parseLabel(text);
  if (!text.trim()) return null;
  if (parsed.unknown) return <span className="badge warn">Texte inconnu : mission personnalisée, rôle et couverture à préciser (aucune couverture automatique)</span>;
  return (
    <span>
      {parsed.roles.map((r) => (
        <span key={r} className="chip" style={{ background: ROLES[r].color ?? HIGHLIGHT_WEB.lightGray }}>
          {ROLES[r].label}
        </span>
      ))}
      {parsed.sequence && <span className="badge">séquence « puis »</span>}
      {parsed.alternatives.length > 1 && <span className="badge">choix « ou »</span>}
      {parsed.optional && <span className="badge">si nécessaire</span>}
    </span>
  );
}

export function CellEditor(props: {
  plan: Plan;
  cell: GridCell | null;
  empty: { col: string; row: GridRow } | null;
  clipboard: Para[] | null;
  swapping: boolean;
  onAction: (a: EditAction) => void;
  onClose: () => void;
}) {
  const { cell, plan } = props;
  const [text, setText] = useState('');
  const [start, setStart] = useState<Minute | null>(null);
  const [end, setEnd] = useState<Minute | null>(null);
  const [splitAt, setSplitAt] = useState<Minute | null>(null);
  useEffect(() => {
    if (cell) {
      setText(paraText(cell.paras));
      setStart(cell.start);
      setEnd(cell.end);
      setSplitAt(null);
    } else if (props.empty) {
      setText('');
      setStart(props.empty.row.start);
      setEnd(props.empty.row.end);
    }
  }, [cell?.id, props.empty?.col, props.empty?.row.id]);

  if (!cell && !props.empty) {
    return <p className="muted">Cliquer sur une case pour l’éditer (double-clic : édition directe). Cliquer sur une case vide pour ajouter une mission.</p>;
  }
  const colId = cell?.col ?? props.empty!.col;
  const col = plan.columns.find((c) => c.id === colId);
  if (colId === APOURVOIR_COL) return <p className="muted">Colonne « À pourvoir » : calculée à partir des déficits.</p>;

  if (!cell && props.empty) {
    return (
      <div className="col" data-testid="cell-editor">
        <strong>Nouvelle case — {col?.header || 'CPE'}</strong>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Texte de la mission" style={{ minHeight: 50 }} />
        <RoleChips text={text} />
        <div className="row">
          <TimeInput value={start} onChange={setStart} label="Début" />
          <TimeInput value={end} onChange={setEnd} label="Fin" />
        </div>
        <div className="row">
          {QUICK.slice(0, 8).map((r) => (
            <button key={r} className="small" onClick={() => setText(ROLES[r].canonical)}>
              {ROLES[r].label}
            </button>
          ))}
        </div>
        <div className="row">
          <button className="primary" disabled={!text.trim() || start === null || end === null} onClick={() => props.onAction({ kind: 'add', col: colId, start: start!, end: end!, text })}>
            Ajouter
          </button>
          {props.clipboard && (
            <button onClick={() => props.onAction({ kind: 'add', col: colId, start: start!, end: end!, text: props.clipboard!.map((p) => p.runs.map((r) => r.text).join('')).join('\n') })}>Coller</button>
          )}
          <button className="ghost" onClick={props.onClose}>
            Fermer
          </button>
        </div>
      </div>
    );
  }
  const c = cell!;
  const locked = !!c.locked;
  return (
    <div className="col" data-testid="cell-editor">
      <div className="row">
        <strong className="grow">
          {col?.header || 'CPE'} — {fmtRange(c.start, c.end)}
        </strong>
        {locked && <span className="badge">🔒 verrouillée</span>}
        {c.pending && <span className="badge warn">non validée</span>}
      </div>
      <div style={{ background: 'var(--panel2)', padding: 6, borderRadius: 6, textAlign: 'center' }}>{c.dark ? <em className="muted">Hors service / indisponible</em> : <RunsView paras={c.paras} />}</div>
      {c.reason && <div className="issue info">{c.reason}</div>}
      <textarea value={text} onChange={(e) => setText(e.target.value)} disabled={locked} style={{ minHeight: 50 }} data-testid="cell-text" />
      <RoleChips text={text} />
      <div className="row">
        {QUICK.map((r) => (
          <button key={r} className="small" disabled={locked} onClick={() => setText(ROLES[r].canonical)} title="Poste canonique">
            {ROLES[r].label}
          </button>
        ))}
      </div>
      <div className="row">
        <button className="primary" disabled={locked || text === paraText(c.paras)} onClick={() => props.onAction({ kind: 'text', text })} data-testid="apply-text">
          Appliquer le texte
        </button>
      </div>
      <div className="row">
        <span>Horaires</span>
        <TimeInput value={start} onChange={setStart} label="Début" disabled={locked} />
        <TimeInput value={end} onChange={setEnd} label="Fin" disabled={locked} />
        <button className="small" disabled={locked || start === null || end === null || (start === c.start && end === c.end)} onClick={() => props.onAction({ kind: 'times', start: start!, end: end! })}>
          Modifier
        </button>
      </div>
      <div className="row">
        <span>Scinder à</span>
        <TimeInput value={splitAt} onChange={setSplitAt} label="Heure de scission" disabled={locked} />
        <button className="small" disabled={locked || splitAt === null} onClick={() => props.onAction({ kind: 'split', at: splitAt! })}>
          Scinder
        </button>
        <button className="small" disabled={locked} onClick={() => props.onAction({ kind: 'mergeNext' })}>
          Fusionner avec la suivante
        </button>
      </div>
      <div className="row">
        <span>Intervertir avec</span>
        <select
          disabled={locked}
          value=""
          onChange={(e) => e.target.value && props.onAction({ kind: 'move', toCol: e.target.value })}
          aria-label="Intervertir avec"
          title="Intervertit les créneaux des deux personnes sur les mêmes horaires"
        >
          <option value="">—</option>
          {plan.columns
            .filter((x) => x.id !== c.col && x.id !== APOURVOIR_COL)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.header || 'CPE'}
              </option>
            ))}
        </select>
        <button className="small" disabled={locked} onClick={() => props.onAction({ kind: 'swapMode' })}>
          {props.swapping ? 'Cliquer la case cible…' : 'Échanger avec…'}
        </button>
      </div>
      <div className="row">
        <button className="small" onClick={() => props.onAction({ kind: 'copy' })}>
          Copier
        </button>
        <button className="small" disabled={locked || !props.clipboard} onClick={() => props.onAction({ kind: 'paste' })}>
          Coller
        </button>
        <button className="small danger" disabled={locked} onClick={() => props.onAction({ kind: 'delete' })}>
          Vider
        </button>
        <span className="spacer" />
        {c.pending && (
          <button className="small primary" onClick={() => props.onAction({ kind: 'validate' })}>
            OK (valider)
          </button>
        )}
        {locked && (
          <button className="small" onClick={() => props.onAction({ kind: 'unlock' })} data-testid="unlock">
            Déverrouiller
          </button>
        )}
      </div>
      <p className="muted" style={{ fontSize: 11.5 }}>
        Fusion verticale uniquement si contiguë et même personne. Valider = accepter et verrouiller. Les données sous-jacentes sont revérifiées à chaque édition.
      </p>
    </div>
  );
}

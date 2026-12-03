/** Comparaison minute par minute et explication factuelle des changements. */
import { paraText, parseLabel } from '../domain/roles';
import { norm } from '../domain/text';
import { fmtRange, type Minute } from '../domain/time';
import type { Change, GridCell, Plan, SolutionStats } from '../domain/types';
import { isAvailable, missionParas, type DayContext, type Mission } from './context';

function textAt(cells: GridCell[], t0: Minute, t1: Minute): { text: string; cell: GridCell | null } {
  const c = cells.find((x) => x.start <= t0 && x.end >= t1);
  if (!c) return { text: '', cell: null };
  if (c.dark) return { text: '', cell: c };
  return { text: paraText(missionParas(c)), cell: c };
}

function same(a: string, b: string): boolean {
  return norm(a) === norm(b);
}

export interface Diff {
  changes: Change[];
  stats: Pick<SolutionStats, 'aedChangedMinutes' | 'cpeAddedMinutes' | 'cpeAddedMissions'>;
}

export function compareByMinute(ctx: DayContext, plan: Plan, missions: Mission[]): Diff {
  const base = ctx.base;
  const mById = new Map(missions.map((m) => [m.id, m]));
  const changes: Change[] = [];
  let aed = 0;
  let cpeMin = 0;
  const cpeAddedParents = new Set<string>();
  const name = (id: string | null) => (id ? ctx.persons.find((p) => p.id === id)?.name ?? id : '?');

  for (const p of ctx.persons) {
    if (p.start === null) continue; // absent : exclu des minutes modifiées
    const baseColId = p.replaces ? ctx.persons.find((x) => x.id === p.replaces)?.columnId : p.columnId;
    const baseCells = baseColId ? base.cells.filter((c) => c.col === baseColId) : [];
    const col = plan.columns.find((c) => c.personId === p.id);
    const solCells = col ? plan.cells.filter((c) => c.col === col.id) : [];
    const pts = [...new Set([...baseCells, ...solCells].flatMap((c) => [c.start, c.end]))].sort((a, b) => a - b);
    let cur: Change | null = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = pts[i];
      const t1 = pts[i + 1];
      const b = textAt(baseCells, t0, t1);
      const a = textAt(solCells, t0, t1);
      if (same(a.text, b.text)) {
        cur = null;
        continue;
      }
      const presentHere = isAvailable(p, t0, t1);
      if (presentHere || a.text) {
        if (p.kind === 'cpe') {
          if (a.text) {
            cpeMin += t1 - t0;
            const mid = a.cell?.missionIds?.[0];
            if (mid) cpeAddedParents.add(mById.get(mid)?.parent ?? mid);
          }
        } else aed += t1 - t0;
      }
      const reason = explain(ctx, p.id, a.cell, b.text, a.text, t0, t1, mById, name);
      if (cur && cur.end === t0 && cur.before === b.text && cur.after === a.text) cur.end = t1;
      else {
        cur = { person: p.id, start: t0, end: t1, before: b.text, after: a.text, reason: reason.text, cascade: reason.cascade };
        changes.push(cur);
      }
    }
  }
  return { changes, stats: { aedChangedMinutes: aed, cpeAddedMinutes: cpeMin, cpeAddedMissions: cpeAddedParents.size } };
}

function explain(
  ctx: DayContext,
  pid: string,
  cell: GridCell | null,
  before: string,
  after: string,
  t0: Minute,
  t1: Minute,
  mById: Map<string, Mission>,
  name: (id: string | null) => string,
): { text: string; cascade: boolean } {
  const p = ctx.persons.find((x) => x.id === pid)!;
  if (!after) {
    if (!isAvailable(p, t0, t1)) return { text: `${p.name} indisponible ${fmtRange(t0, t1)}.`, cascade: false };
    return { text: `« ${before} » retiré à ${p.name}.`, cascade: true };
  }
  if (cell?.origin === 'filler') {
    return { text: `Temps libéré pour ${p.name} : ${after} (aide bureau visée en premier, puis gestion des entrées-sorties).`, cascade: true };
  }
  const mid = cell?.missionIds?.find((id) => {
    const m = mById.get(id);
    return m && m.start <= t0 && m.end >= t1;
  }) ?? cell?.missionIds?.[0];
  const m = mid ? mById.get(mid) : undefined;
  if (!m) return { text: `Modification manuelle.`, cascade: false };
  let text: string;
  let cascade = false;
  if (m.fixedReason === 'force') text = `Contrainte saisie : ${p.name} affecté(e) à « ${after} ».`;
  else if (m.refHolder === null) text = `Nouvelle demande (${m.added ? 'règle ou contrainte' : 'à pourvoir'}) : ${p.name} assure « ${after} ».`;
  else if (m.refHolder === pid) text = `${p.name} conserve « ${after} » (bornes ajustées).`;
  else {
    const q = ctx.persons.find((x) => x.id === m.refHolder);
    if (!q || q.start === null) text = `${name(m.refHolder)} est absent(e) ; ${p.name} reprend « ${after} ».`;
    else if (!isAvailable(q, m.start, m.end)) text = `${q.name} indisponible ${fmtRange(m.start, m.end)} ; ${p.name} reprend « ${after} ».`;
    else {
      text = `${p.name} reprend « ${after} » de ${q.name} (modification en cascade).`;
      cascade = true;
    }
  }
  if (m.meal && m.category === 'personal' && m.added) text = `Repas de ${p.name} déplacé ${fmtRange(m.start, m.end)} (autorisation de déplacement).`;
  // contexte : le bureau du matin reste couvert ?
  if (parseLabel(after).roles.includes('BUREAU') && m.morningBureau) text += ` Le bureau de ${fmtRange(m.start, m.end).replace('-', ' à ')} reste couvert.`;
  return { text, cascade };
}

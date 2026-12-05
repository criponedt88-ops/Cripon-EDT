/** Opérations d'édition manuelle du planning (pures, avec contrôle de collision). */
import { autoParas, paraText } from './roles';
import { uid } from './text';
import { fmtRange, type Minute } from './time';
import type { GridCell, Para, Plan } from './types';
import { APOURVOIR_COL, buildRows } from '../solver/assemble';

export class EditError extends Error {}

function clonePlan(p: Plan): Plan {
  return structuredClone(p);
}

function finalize(plan: Plan): Plan {
  plan.cells.sort((a, b) => (a.col < b.col ? -1 : a.col > b.col ? 1 : a.start - b.start));
  plan.rows = buildRows(plan.rows, plan.cells);
  return plan;
}

function collides(plan: Plan, cell: Pick<GridCell, 'id' | 'col' | 'start' | 'end'>): GridCell | undefined {
  return plan.cells.find((c) => c.id !== cell.id && c.col === cell.col && c.start < cell.end && cell.start < c.end);
}

function touch(c: GridCell): void {
  c.pending = true;
  c.locked = false;
  c.origin = 'manual';
}

export function setCellText(plan: Plan, cellId: string, text: string): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (!c) throw new EditError('Case introuvable.');
  if (c.locked) throw new EditError('Case verrouillée : déverrouiller avant de modifier.');
  if (paraText(c.paras) === text) return plan;
  c.paras = text.trim() ? autoParas(text.trim()) : [];
  c.dark = false;
  touch(c);
  if (!text.trim()) p.cells = p.cells.filter((x) => x.id !== cellId);
  return finalize(p);
}

export function setCellTimes(plan: Plan, cellId: string, start: Minute, end: Minute): Plan {
  if (end <= start) throw new EditError('Horaires incohérents.');
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (!c) throw new EditError('Case introuvable.');
  if (c.locked) throw new EditError('Case verrouillée.');
  const other = collides(p, { ...c, start, end });
  if (other) throw new EditError(`Chevauchement avec « ${paraText(other.paras) || 'case sombre'} » ${fmtRange(other.start, other.end)}.`);
  c.start = start;
  c.end = end;
  touch(c);
  return finalize(p);
}

export function addCell(plan: Plan, col: string, start: Minute, end: Minute, text: string): Plan {
  const p = clonePlan(plan);
  const cell: GridCell = { id: uid('cell'), col, start, end, paras: autoParas(text), origin: 'manual', pending: true };
  const other = collides(p, cell);
  if (other) throw new EditError(`Chevauchement avec « ${paraText(other.paras)} ».`);
  p.cells.push(cell);
  return finalize(p);
}

export function deleteCell(plan: Plan, cellId: string): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (c?.locked) throw new EditError('Case verrouillée.');
  p.cells = p.cells.filter((x) => x.id !== cellId);
  return finalize(p);
}

export function splitCell(plan: Plan, cellId: string, at: Minute): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (!c) throw new EditError('Case introuvable.');
  if (c.locked) throw new EditError('Case verrouillée.');
  if (at <= c.start || at >= c.end) throw new EditError(`L'heure de scission doit être comprise dans ${fmtRange(c.start, c.end)}.`);
  const second: GridCell = { ...structuredClone(c), id: uid('cell'), start: at };
  c.end = at;
  touch(c);
  touch(second);
  p.cells.push(second);
  return finalize(p);
}

/** Fusion verticale : même colonne (même personne) et cases contiguës uniquement. */
export function mergeCells(plan: Plan, aId: string, bId: string): Plan {
  const p = clonePlan(plan);
  let a = p.cells.find((x) => x.id === aId);
  let b = p.cells.find((x) => x.id === bId);
  if (!a || !b) throw new EditError('Case introuvable.');
  if (a.col !== b.col) throw new EditError('Fusion impossible : cases de deux personnes différentes.');
  if (a.start > b.start) [a, b] = [b, a];
  if (a.end !== b.start) throw new EditError('Fusion impossible : cases non contiguës.');
  if (a.locked || b.locked) throw new EditError('Case verrouillée.');
  const ta = paraText(a.paras);
  const tb = paraText(b.paras);
  if (ta !== tb) a.paras = [...a.paras, ...b.paras] as Para[];
  a.end = b.end;
  a.dark = !!(a.dark && b.dark);
  touch(a);
  p.cells = p.cells.filter((x) => x.id !== b!.id);
  return finalize(p);
}

/** Déplace une case vers une autre colonne (même horaire). */
export function moveCell(plan: Plan, cellId: string, toCol: string): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (!c) throw new EditError('Case introuvable.');
  if (c.locked) throw new EditError('Case verrouillée.');
  const other = collides(p, { ...c, col: toCol });
  if (other) throw new EditError(`La personne cible est déjà occupée (« ${paraText(other.paras) || 'hors service'} »). Utiliser « Échanger ».`);
  c.col = toCol;
  c.id = uid('cell');
  touch(c);
  return finalize(p);
}

/** Échange le contenu de deux cases. */
export function swapCells(plan: Plan, aId: string, bId: string): Plan {
  const p = clonePlan(plan);
  const a = p.cells.find((x) => x.id === aId);
  const b = p.cells.find((x) => x.id === bId);
  if (!a || !b) throw new EditError('Case introuvable.');
  if (a.locked || b.locked) throw new EditError('Case verrouillée.');
  [a.paras, b.paras] = [b.paras, a.paras];
  [a.dark, b.dark] = [b.dark, a.dark];
  touch(a);
  touch(b);
  return finalize(p);
}

/**
 * Glisser-déposer : intervertit le contenu de deux colonnes sur la plage [start, end[.
 * Les cases qui débordent de la plage sont coupées ; les horaires sont conservés.
 * Refusé si l'une des deux personnes est hors service sur la plage.
 */
export function swapRange(plan: Plan, colA: string, colB: string, start: Minute, end: Minute): Plan {
  if (colA === colB) return plan;
  if (end <= start) throw new EditError('Plage horaire vide.');
  const p = clonePlan(plan);
  const header = (col: string) => p.columns.find((c) => c.id === col)?.header || 'CPE';
  const inRange = (col: string) => p.cells.filter((c) => c.col === col && c.start < end && start < c.end);
  for (const col of [colA, colB]) {
    const dark = inRange(col).find((c) => c.dark);
    if (dark) throw new EditError(`${header(col)} est hors service ${fmtRange(Math.max(dark.start, start), Math.min(dark.end, end))} : déplacement impossible sur cette plage.`);
  }
  const moved: GridCell[] = [];
  for (const [from, to] of [[colA, colB], [colB, colA]] as const) {
    for (const c of inRange(from)) {
      // parties hors plage : restent en place
      if (c.start < start) p.cells.push({ ...structuredClone(c), id: uid('cell'), end: start });
      if (c.end > end) p.cells.push({ ...structuredClone(c), id: uid('cell'), start: end });
      p.cells = p.cells.filter((x) => x.id !== c.id);
      moved.push({ ...structuredClone(c), id: uid('cell'), col: to, start: Math.max(c.start, start), end: Math.min(c.end, end), origin: 'manual', pending: false, locked: false });
    }
  }
  if (!moved.length) return plan;
  p.cells.push(...moved);
  return finalize(p);
}

/**
 * Glisser-déposer de plusieurs plages vers une même colonne (sélection multiple).
 * Refusé si deux plages se chevauchent dans le temps : l'échange serait ambigu.
 */
export function swapRanges(plan: Plan, moves: { from: string; to: string; start: Minute; end: Minute }[]): Plan {
  // plages d'une même colonne qui se touchent : fusionnées
  const ms: typeof moves = [];
  for (const m of moves.filter((x) => x.from !== x.to && x.end > x.start).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.start - b.start))) {
    const last = ms[ms.length - 1];
    if (last && last.from === m.from && last.to === m.to && m.start <= last.end) last.end = Math.max(last.end, m.end);
    else ms.push({ ...m });
  }
  for (let i = 0; i < ms.length; i++)
    for (let j = i + 1; j < ms.length; j++)
      if (ms[i].start < ms[j].end && ms[j].start < ms[i].end)
        throw new EditError(`Deux plages sélectionnées se chevauchent (${fmtRange(ms[i].start, ms[i].end)} et ${fmtRange(ms[j].start, ms[j].end)}) : elles ne peuvent pas aller sur la même personne aux mêmes heures.`);
  let p = plan;
  for (const m of ms) p = swapRange(p, m.from, m.to, m.start, m.end);
  return p;
}

/**
 * Touche Suppr : vide les plages sélectionnées (les cases qui débordent sont coupées).
 * Les cases sombres (hors service) restent.
 */
export function clearRanges(plan: Plan, ranges: { col: string; start: Minute; end: Minute }[]): Plan {
  const p = clonePlan(plan);
  let removed = 0;
  for (const r of ranges) {
    for (const c of p.cells.filter((x) => x.col === r.col && !x.dark && x.start < r.end && r.start < x.end)) {
      if (c.start < r.start) p.cells.push({ ...structuredClone(c), id: uid('cell'), end: r.start });
      if (c.end > r.end) p.cells.push({ ...structuredClone(c), id: uid('cell'), start: r.end });
      p.cells = p.cells.filter((x) => x.id !== c.id);
      removed++;
    }
  }
  return removed ? finalize(p) : plan;
}

/**
 * Renomme l'en-tête d'une colonne (pour cette journée uniquement).
 * `replacement` : la colonne d'un absent devient celle d'un remplaçant (créneaux assurés).
 */
export function renameColumn(plan: Plan, colId: string, header: string, opts: { replacement?: boolean } = {}): Plan {
  const p = clonePlan(plan);
  const col = p.columns.find((c) => c.id === colId);
  if (!col) throw new EditError('Colonne introuvable.');
  const h = header.trim();
  if (!h) throw new EditError('Le nom de la colonne ne peut pas être vide.');
  if (col.header === h) return plan;
  col.header = h;
  if (opts.replacement && col.personId) {
    col.replaces = col.personId;
    col.personId = null;
    delete col.candidates;
  }
  return p;
}

/** Ajoute la colonne « À pourvoir » (créneaux à attribuer), à droite du planning. */
export function addAPourvoir(plan: Plan): Plan {
  if (plan.columns.some((c) => c.id === APOURVOIR_COL)) return plan;
  const p = clonePlan(plan);
  p.columns.push({ id: APOURVOIR_COL, header: 'À POURVOIR', kind: 'extra', personId: null });
  return p;
}

/**
 * Ajoute au planning (de base) la colonne d'une nouvelle personne, avant la CPE et « À pourvoir ».
 * En dehors de ses horaires, la colonne est grisée (hors service).
 */
export function addPersonColumn(plan: Plan, person: { id: string; name: string }, hours: { start: Minute; end: Minute }): Plan {
  const colId = `col_${person.id}`;
  if (plan.columns.some((c) => c.id === colId || c.personId === person.id)) return plan;
  if (hours.end <= hours.start) throw new EditError('Horaires invalides : la fin doit suivre le début.');
  const p = clonePlan(plan);
  const at = p.columns.findIndex((c) => c.kind === 'cpe' || c.id === APOURVOIR_COL);
  const col = { id: colId, header: person.name.trim().toUpperCase(), kind: 'aed' as const, personId: person.id };
  if (at < 0) p.columns.push(col);
  else p.columns.splice(at, 0, col);
  if (p.rows.length) {
    const t0 = Math.min(...p.rows.map((r) => r.start));
    const t1 = Math.max(...p.rows.map((r) => r.end));
    const dark = (start: Minute, end: Minute): GridCell => ({ id: uid('c'), col: colId, start, end, paras: [], dark: true, origin: 'reference' });
    if (hours.start > t0) p.cells.push(dark(t0, Math.min(hours.start, t1)));
    if (hours.end < t1) p.cells.push(dark(Math.max(hours.end, t0), t1));
  }
  return finalize(p);
}

/** Retire une colonne et toutes ses cases. */
export function removeColumn(plan: Plan, colId: string): Plan {
  if (!plan.columns.some((c) => c.id === colId)) return plan;
  const p = clonePlan(plan);
  p.columns = p.columns.filter((c) => c.id !== colId);
  p.cells = p.cells.filter((c) => c.col !== colId);
  return finalize(p);
}

export function pasteInto(plan: Plan, cellId: string, paras: Para[]): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (!c) throw new EditError('Case introuvable.');
  if (c.locked) throw new EditError('Case verrouillée.');
  c.paras = structuredClone(paras);
  c.dark = false;
  touch(c);
  return finalize(p);
}

/** Validation = acceptation et verrouillage automatique. */
export function validateCell(plan: Plan, cellId: string): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (c) {
    c.pending = false;
    c.locked = true;
  }
  return p;
}

export function unlockCell(plan: Plan, cellId: string): Plan {
  const p = clonePlan(plan);
  const c = p.cells.find((x) => x.id === cellId);
  if (c) c.locked = false;
  return p;
}

export function validateAll(plan: Plan): Plan {
  const p = clonePlan(plan);
  for (const c of p.cells) {
    if (c.pending) {
      c.pending = false;
      c.locked = true;
    }
  }
  return p;
}

/** Historique annuler / rétablir + journal des actions. */
export interface EditHistory {
  past: Plan[];
  present: Plan;
  future: Plan[];
  journal: { at: string; action: string }[];
}

export function historyInit(plan: Plan): EditHistory {
  return { past: [], present: plan, future: [], journal: [] };
}

export function historyPush(h: EditHistory, plan: Plan, action: string): EditHistory {
  if (plan === h.present) return h;
  return { past: [...h.past.slice(-99), h.present], present: plan, future: [], journal: [...h.journal, { at: new Date().toISOString(), action }] };
}

export function undo(h: EditHistory): EditHistory {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], journal: [...h.journal, { at: new Date().toISOString(), action: 'Annuler' }] };
}

export function redo(h: EditHistory): EditHistory {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), journal: [...h.journal, { at: new Date().toISOString(), action: 'Rétablir' }] };
}

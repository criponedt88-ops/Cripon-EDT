/** Paramètres de l'établissement : créneaux horaires des modèles et liste des postes (avec couleur). */
import { addPersonColumn } from './edit';
import { ROLE_CODES, ROLES } from './roles';
import { slug } from './text';
import { fmt, fmtRange, WEEKDAY_LABEL, type Minute, type Weekday } from './time';
import { buildRows } from '../solver/assemble';
import { SCHEMA_VERSION, type DayTemplate, type GridCell, type GridRow, type Person, type Plan } from './types';

// ---------------------------------------------------------------------------
// Créneaux horaires : suite continue (la fin d'un créneau est le début du suivant)

export interface Slot {
  start: Minute;
  end: Minute;
}
export type SlotsConfig = Partial<Record<Weekday, Slot[]>>;

/** Grille par défaut : 7h30 → 18h00 par demi-heures. */
export function defaultSlots(): Slot[] {
  const out: Slot[] = [];
  for (let t = 7 * 60 + 30; t < 18 * 60; t += 30) out.push({ start: t, end: t + 30 });
  return out;
}

/** Créneaux déduits des lignes d'un modèle existant (bornes successives). */
export function slotsFromRows(rows: GridRow[]): Slot[] {
  const cuts = [...new Set(rows.flatMap((r) => [r.start, r.end]))].sort((a, b) => a - b);
  const out: Slot[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) out.push({ start: cuts[i], end: cuts[i + 1] });
  return out;
}

export function rowsFromSlots(slots: Slot[]): GridRow[] {
  return slots.map((s) => ({ id: `r${s.start}`, label: fmtRange(s.start, s.end), start: s.start, end: s.end }));
}

export class SlotError extends Error {}

/** Change la fin du créneau i : le créneau suivant commence à cette heure. */
export function setSlotEnd(slots: Slot[], i: number, end: Minute): Slot[] {
  const s = slots[i];
  if (!s) throw new SlotError('Créneau introuvable.');
  if (end <= s.start) throw new SlotError(`La fin doit être après ${fmt(s.start)}.`);
  const next = slots[i + 1];
  if (next && end >= next.end) throw new SlotError(`La fin doit être avant la fin du créneau suivant (${fmtRange(next.start, next.end)}). Supprimer ce créneau si besoin.`);
  return slots.map((x, k) => (k === i ? { ...x, end } : k === i + 1 ? { ...x, start: end } : x));
}

/** Change le début du premier créneau. */
export function setFirstStart(slots: Slot[], start: Minute): Slot[] {
  if (!slots.length) return [{ start, end: start + 30 }];
  if (start >= slots[0].end) throw new SlotError('Le début doit être avant la fin du premier créneau.');
  return [{ ...slots[0], start }, ...slots.slice(1)];
}

/** Coupe le créneau i en deux (au milieu, arrondi à 5 min). */
export function splitSlot(slots: Slot[], i: number): Slot[] {
  const s = slots[i];
  if (!s) return slots;
  if (s.end - s.start < 10) throw new SlotError('Créneau trop court pour être divisé.');
  const mid = s.start + Math.max(5, Math.round((s.end - s.start) / 2 / 5) * 5);
  const at = Math.min(mid, s.end - 5);
  return [...slots.slice(0, i), { start: s.start, end: at }, { start: at, end: s.end }, ...slots.slice(i + 1)];
}

/** Ajoute un créneau de 30 min après le dernier. */
export function appendSlot(slots: Slot[]): Slot[] {
  const last = slots[slots.length - 1];
  const start = last ? last.end : 7 * 60 + 30;
  return [...slots, { start, end: start + 30 }];
}

/** Supprime le créneau i : le précédent (ou le suivant pour le premier) s'étend pour rester continu. */
export function removeSlot(slots: Slot[], i: number): Slot[] {
  const s = slots[i];
  if (!s || slots.length <= 1) return slots;
  if (i === 0) return [{ ...slots[1], start: s.start }, ...slots.slice(2)];
  return slots.flatMap((x, k) => (k === i ? [] : k === i - 1 ? [{ ...x, end: s.end }] : [x]));
}

/** Créneaux à utiliser pour un jour : paramétrés, sinon ceux du modèle actuel, sinon la grille par défaut. */
export function slotsFor(wd: Weekday, config: SlotsConfig | null, templatePlan?: Plan | null): Slot[] {
  const saved = config?.[wd];
  if (saved && saved.length) return saved;
  if (templatePlan?.rows.length) return slotsFromRows(templatePlan.rows);
  return defaultSlots();
}

// ---------------------------------------------------------------------------
// Postes

export interface Poste {
  id: string;
  /** Texte écrit dans les cases (reconnu partout où il apparaît) */
  label: string;
  /** Couleur de surlignage (#RRGGBB) ; vide = aucune */
  color: string;
}

/** Postes connus de l'application (un par libellé). */
export function defaultPostes(): Poste[] {
  const seen = new Set<string>();
  const out: Poste[] = [];
  for (const code of ROLE_CODES) {
    const r = ROLES[code];
    const key = r.canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: code.toLowerCase(), label: r.canonical, color: r.color ?? '' });
  }
  return out;
}

export function newPosteId(label: string, existing: Poste[]): string {
  let id = slug(label) || 'poste';
  while (existing.some((p) => p.id === id)) id += '_';
  return id;
}

/** Palette proposée pour les postes. */
export const POSTE_PALETTE = ['#9BE6EB', '#A7E6AF', '#E8A6E5', '#F4E59A', '#F5A5A5', '#C6CBD3', '#9AA0AA', '#8FB3F0', '#FFC58F', '#C9B3F5', '#B8E986', '#FFD1DC', '#7FD1C1', '#E0C097'];

export interface Segment {
  text: string;
  color?: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Expression reconnaissant les postes colorés (le plus long d'abord : « Aide bureau » avant « Bureau »). */
export function posteMatcher(postes: Poste[]): { re: RegExp; colors: Map<string, string> } | null {
  const colored = postes.filter((p) => p.color && p.label.trim());
  if (!colored.length) return null;
  const colors = new Map(colored.map((p) => [p.label.trim().toLowerCase(), p.color]));
  const alts = [...colors.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  return { re: new RegExp(`(?<![\\p{L}\\p{N}])(${alts.join('|')})(?![\\p{L}\\p{N}])`, 'giu'), colors };
}

/** Découpe un texte : les noms de postes colorés reçoivent leur couleur. */
export function colorSegments(text: string, m: ReturnType<typeof posteMatcher>): Segment[] {
  if (!m || !text) return [{ text }];
  const out: Segment[] = [];
  let last = 0;
  m.re.lastIndex = 0;
  for (let r = m.re.exec(text); r; r = m.re.exec(text)) {
    if (r.index > last) out.push({ text: text.slice(last, r.index) });
    out.push({ text: r[0], color: m.colors.get(r[0].toLowerCase()) });
    last = r.index + r[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out.length ? out : [{ text }];
}

// ---------------------------------------------------------------------------
// Nouveau modèle : créneaux du jour + une colonne par personne qui travaille ce jour

function darkOutside(plan: Plan, colId: string, hours: { start: Minute; end: Minute } | null | undefined): void {
  if (!hours || !plan.rows.length) return;
  const t0 = plan.rows[0].start;
  const t1 = plan.rows[plan.rows.length - 1].end;
  const dark = (start: Minute, end: Minute): GridCell => ({ id: `c_${colId}_${start}`, col: colId, start, end, paras: [], dark: true, origin: 'reference' });
  if (hours.start > t0) plan.cells.push(dark(t0, Math.min(hours.start, t1)));
  if (hours.end < t1) plan.cells.push(dark(Math.max(hours.end, t0), t1));
}

export function blankTemplate(wd: Weekday, people: Person[], slots: Slot[]): DayTemplate {
  let plan: Plan = { title: WEEKDAY_LABEL[wd].toUpperCase(), weekday: wd, columns: [], rows: rowsFromSlots(slots), cells: [], notes: [] };
  for (const p of people.filter((x) => x.active && x.kind === 'aed' && x.hours[wd])) plan = addPersonColumn(plan, p, p.hours[wd]!);
  const cpe = people.find((p) => p.kind === 'cpe');
  plan = { ...plan, columns: [...plan.columns, { id: 'col_cpe', header: '', kind: 'cpe', personId: cpe?.id ?? 'cpe' }] };
  if (cpe?.hours[wd]) {
    darkOutside(plan, 'col_cpe', cpe.hours[wd]);
    plan = { ...plan, rows: buildRows(plan.rows, plan.cells) };
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    weekday: wd,
    plan,
    infoNotes: [],
    source: { fileName: null, importedAt: new Date().toISOString() },
    issues: [],
  };
}

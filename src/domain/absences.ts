/** Absences du jour : plages où une personne n'assure pas ses créneaux (mise en évidence). */
import { fmt, fmtRange, type Minute } from './time';
import type { DayEvent, GridColumn, Person, Plan } from './types';

const DAY: [Minute, Minute] = [0, 24 * 60];

/** Plages d'absence par personne, déduites des contraintes saisies. */
export function absenceWindows(events: DayEvent[], people: Person[]): Map<string, [Minute, Minute][]> {
  const out = new Map<string, [Minute, Minute][]>();
  const push = (id: string, w: [Minute, Minute]) => out.set(id, [...(out.get(id) ?? []), w]);
  for (const e of events) {
    if (e.type === 'absence') push(e.person, e.allDay ? DAY : [e.start, e.end]);
    else if (e.type === 'arrival') push(e.person, [0, e.at]);
    else if (e.type === 'departure') push(e.person, [e.at, DAY[1]]);
    else if (e.type === 'unavailable') push(e.person, [e.start, e.end]);
    else if (e.type === 'cpeAbsent') {
      const cpe = people.find((p) => p.kind === 'cpe');
      if (cpe) push(cpe.id, DAY);
    }
  }
  return out;
}

/** Personne affichée dans une colonne (colonne commune : identité choisie). */
export function personOfColumn(col: GridColumn, events: DayEvent[]): string | null {
  if (col.candidates) {
    const id = events.find((e) => e.type === 'identity');
    if (id && id.type === 'identity' && col.candidates.includes(id.person)) return id.person;
  }
  return col.personId;
}

/** Cases non assurées : contenu d'une colonne dont la personne est absente à ce moment. */
export function uncoveredCells(plan: Plan, events: DayEvent[], people: Person[]): Set<string> {
  const windows = absenceWindows(events, people);
  const out = new Set<string>();
  if (!windows.size) return out;
  for (const col of plan.columns) {
    const pid = personOfColumn(col, events);
    const ws = pid ? windows.get(pid) : undefined;
    if (!ws) continue;
    for (const c of plan.cells) {
      if (c.col !== col.id || c.dark || !c.paras.length) continue;
      if (ws.some(([a, b]) => c.start < b && a < c.end)) out.add(c.id);
    }
  }
  return out;
}

/** Libellé court de l'absence d'une colonne (en-tête), ou null. */
export function absenceLabel(col: GridColumn, events: DayEvent[], people: Person[]): string | null {
  const pid = personOfColumn(col, events);
  const ws = pid ? absenceWindows(events, people).get(pid) : undefined;
  if (!ws?.length) return null;
  if (ws.some(([a, b]) => a <= 0 && b >= DAY[1])) return 'absent(e)';
  return ws
    .map(([a, b]) => (a <= 0 ? `avant ${fmt(b)}` : b >= DAY[1] ? `après ${fmt(a)}` : fmtRange(a, b)))
    .join(', ');
}

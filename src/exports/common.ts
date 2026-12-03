import { longDate } from '../domain/time';
import type { Plan } from '../domain/types';
import { APOURVOIR_COL } from '../solver/assemble';
import { layout } from '../ui/components/Timetable';

export interface ExportOptions {
  date: string;
  hideAPourvoir?: boolean;
}

export function exportFileName(date: string, ext: string): string {
  return `EDT - ${longDate(date)}.${ext}`;
}

export function exportTitle(_plan: Plan, date: string): string {
  return longDate(date).toUpperCase();
}

/** Grille prête à l'export : colonnes retenues, lignes, cases avec rowSpan. */
export function exportGrid(plan: Plan, opts: ExportOptions) {
  const p: Plan = { ...plan, columns: plan.columns.filter((c) => !(opts.hideAPourvoir && c.id === APOURVOIR_COL)) };
  const { rows, slots } = layout(p);
  return { plan: p, rows, slots };
}

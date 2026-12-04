/** Données fictives de démonstration et de test : aucun nom ni planning réel. */
import { applyHouseRules } from '../domain/houseRules';
import { inferHours } from '../import/normalizer';
import { WEEKDAYS, type Weekday } from '../domain/time';
import type { DayTemplate, Person } from '../domain/types';
import templatesJson from './demoTemplates.json';

export const DEMO_TEMPLATES = (templatesJson as unknown as DayTemplate[]).map((t) => ({ ...t, plan: applyHouseRules(t.plan).plan }));

const CPE_HOURS: Record<Weekday, [number, number]> = {
  lundi: [450, 990],
  mardi: [450, 1005],
  mercredi: [450, 720],
  jeudi: [450, 990],
  vendredi: [450, 750],
};

export function demoPeople(): Person[] {
  const base: Person[] = [
    { id: 'morgan', name: 'Morgan', aliases: [], kind: 'aed', active: true, hours: {} },
    { id: 'morgane', name: 'Morgane', aliases: [], kind: 'aed', active: true, hours: {} },
    { id: 'camille', name: 'Camille', aliases: ['cam'], kind: 'aed', active: true, hours: {} },
    { id: 'bastien', name: 'Bastien', aliases: ['bast'], kind: 'aed', active: true, hours: {} },
    { id: 'valerie', name: 'Valérie', aliases: ['val'], kind: 'aed', active: true, hours: {} },
    { id: 'cpe', name: 'CPE', aliases: ['cpe', 'la cpe'], kind: 'cpe', active: true, hours: {} },
  ];
  for (const wd of WEEKDAYS) {
    const t = DEMO_TEMPLATES.find((x) => x.weekday === wd);
    for (const p of base) {
      if (p.kind === 'cpe') {
        p.hours[wd] = { start: CPE_HOURS[wd][0], end: CPE_HOURS[wd][1] };
        continue;
      }
      const col = t?.plan.columns.find((c) => c.personId === p.id || c.candidates?.includes(p.id));
      p.hours[wd] = col ? inferHours(t!.plan.cells.filter((c) => c.col === col.id), false) : null;
    }
  }
  return base;
}

export function demoTemplate(wd: Weekday): DayTemplate {
  return structuredClone(DEMO_TEMPLATES.find((t) => t.weekday === wd)!);
}

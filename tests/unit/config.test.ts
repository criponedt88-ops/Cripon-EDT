import { describe, expect, it } from 'vitest';
import {
  appendSlot,
  blankTemplate,
  colorSegments,
  defaultPostes,
  posteMatcher,
  removeSlot,
  setFirstStart,
  setSlotEnd,
  slotsFor,
  slotsFromRows,
  splitSlot,
  type Slot,
} from '../../src/domain/config';
import { demoPeople, demoTemplate } from '../../src/demo/demoData';

const h = (x: string) => {
  const [a, b] = x.split('h');
  return Number(a) * 60 + Number(b || 0);
};
const S = (...r: [string, string][]): Slot[] => r.map(([a, b]) => ({ start: h(a), end: h(b) }));

describe('créneaux horaires', () => {
  const base = S(['7h30', '8h00'], ['8h00', '8h30'], ['8h30', '9h00']);

  it('la fin d’un créneau devient le début du suivant', () => {
    expect(setSlotEnd(base, 0, h('8h10'))).toEqual(S(['7h30', '8h10'], ['8h10', '8h30'], ['8h30', '9h00']));
    expect(setSlotEnd(base, 2, h('9h15')).at(-1)).toEqual({ start: h('8h30'), end: h('9h15') });
  });
  it('refuse une fin incohérente', () => {
    expect(() => setSlotEnd(base, 0, h('7h30'))).toThrow();
    expect(() => setSlotEnd(base, 0, h('8h30'))).toThrow();
    expect(() => setFirstStart(base, h('8h00'))).toThrow();
  });
  it('diviser, ajouter, supprimer restent continus', () => {
    const sp = splitSlot(base, 0);
    expect(sp).toEqual(S(['7h30', '7h45'], ['7h45', '8h00'], ['8h00', '8h30'], ['8h30', '9h00']));
    expect(appendSlot(base).at(-1)).toEqual({ start: h('9h00'), end: h('9h30') });
    expect(removeSlot(base, 1)).toEqual(S(['7h30', '8h30'], ['8h30', '9h00']));
    expect(removeSlot(base, 0)).toEqual(S(['7h30', '8h30'], ['8h30', '9h00']));
    for (const s of [sp, removeSlot(base, 1)]) for (let i = 1; i < s.length; i++) expect(s[i].start).toBe(s[i - 1].end);
  });
  it('par défaut : créneaux du modèle actuel, sinon grille standard', () => {
    const plan = demoTemplate('jeudi').plan;
    const fromTpl = slotsFor('jeudi', null, plan);
    expect(fromTpl).toEqual(slotsFromRows(plan.rows));
    expect(slotsFor('jeudi', { jeudi: base }, plan)).toBe(base);
    expect(slotsFor('jeudi', null, null)[0]).toEqual({ start: h('7h30'), end: h('8h00') });
  });
});

describe('postes et couleurs', () => {
  it('liste d’origine sans doublon', () => {
    const p = defaultPostes();
    expect(new Set(p.map((x) => x.label.toLowerCase())).size).toBe(p.length);
    expect(p.find((x) => x.label === 'Bureau')?.color).toBeTruthy();
  });
  it('le nom d’un poste reçoit sa couleur partout où il apparaît (le plus long d’abord)', () => {
    const m = posteMatcher([
      { id: 'b', label: 'Bureau', color: '#111111' },
      { id: 'a', label: 'Aide bureau', color: '#222222' },
      { id: 'p', label: 'Portillon', color: '#333333' },
      { id: 'x', label: 'Sans couleur', color: '' },
    ]);
    expect(colorSegments('Aide bureau', m)).toEqual([{ text: 'Aide bureau', color: '#222222' }]);
    expect(colorSegments('Ouverture portillon et bureau', m)).toEqual([
      { text: 'Ouverture ' },
      { text: 'portillon', color: '#333333' },
      { text: ' et ' },
      { text: 'bureau', color: '#111111' },
    ]);
    expect(colorSegments('Bureaux', m)).toEqual([{ text: 'Bureaux' }]);
    expect(colorSegments('Sans couleur', m)).toEqual([{ text: 'Sans couleur' }]);
    expect(posteMatcher([{ id: 'x', label: 'X', color: '' }])).toBeNull();
  });
});

describe('nouveau modèle', () => {
  it('créneaux du jour, une colonne par personne qui travaille, grisée hors horaires, puis la CPE', () => {
    const people = demoPeople();
    const slots = S(['7h30', '12h00'], ['12h00', '18h00']);
    const t = blankTemplate('jeudi', people, slots);
    const working = people.filter((p) => p.active && p.kind === 'aed' && p.hours.jeudi);
    expect(t.plan.columns.map((c) => c.personId)).toEqual([...working.map((p) => p.id), people.find((p) => p.kind === 'cpe')!.id]);
    expect(t.plan.columns.at(-1)!.kind).toBe('cpe');
    expect(t.plan.cells.every((c) => c.dark)).toBe(true);
    expect(t.plan.rows[0].start).toBe(h('7h30'));
    expect(t.plan.rows.at(-1)!.end).toBe(h('18h00'));
    for (let i = 1; i < t.plan.rows.length; i++) expect(t.plan.rows[i].start).toBe(t.plan.rows[i - 1].end);
  });
});

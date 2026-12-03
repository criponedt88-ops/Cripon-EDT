import { describe, expect, it } from 'vitest';
import { parseConstraints, normalizeHours } from '../../src/constraints/parserFR';
import { demoPeople, demoTemplate } from '../../src/demo/demoData';

const people = demoPeople();
const plan = demoTemplate('lundi').plan;
const parse = (t: string) => parseConstraints(t, { people, plan });

describe('interpréteur français', () => {
  it('normalise les écritures d’heures', () => {
    expect(normalizeHours('14 h 20, 14:20, 14h, midi')).toBe('14h20, 14h20, 14h, 12h');
  });

  it('départ et affectation dans une même phrase', () => {
    const r = parse('Bastien part à 14h et Camille reste au bureau le matin');
    expect(r.events).toHaveLength(2);
    expect(r.events[0]).toMatchObject({ type: 'departure', person: 'bastien', at: 840 });
    expect(r.events[1]).toMatchObject({ type: 'forceRole', person: 'camille', role: 'BUREAU', suggestion: true });
    // « le matin » = bureau du modèle, à confirmer
    expect(r.problems.some((p) => p.kind === 'ambiguous')).toBe(true);
  });

  it('absence puis remplaçant inconnu désigné par pronom', () => {
    const r = parse('Morgan absent, Léa le remplace de 8h à 16h');
    expect(r.events[0]).toMatchObject({ type: 'absence', person: 'morgan', allDay: true });
    expect(r.events[1]).toMatchObject({ type: 'replacement', for: 'morgan', name: 'Léa', start: 480, end: 960 });
    expect(r.problems).toEqual([]);
  });

  it('ne confond jamais Morgan et Morgane', () => {
    expect(parse('Morgane absente').events[0]).toMatchObject({ person: 'morgane' });
    expect(parse('Morgan absent').events[0]).toMatchObject({ person: 'morgan' });
  });

  it('nom approché : ambiguïté, pas de devinette', () => {
    const r = parse('Morga absente');
    expect(r.events).toHaveLength(0);
    expect(r.problems[0].kind).toBe('ambiguous-person');
  });

  it('heures variées', () => {
    expect(parse('Camille arrive à 8 h 17').events[0]).toMatchObject({ type: 'arrival', at: 497 });
    expect(parse('Valérie part à 14:20').events[0]).toMatchObject({ type: 'departure', at: 860 });
    expect(parse('Bastien indisponible de 10h à 11h').events[0]).toMatchObject({ type: 'unavailable', start: 600, end: 660 });
    expect(parse('Bastien absent de 10h à 12h').events[0]).toMatchObject({ type: 'absence', allDay: false, start: 600, end: 720 });
  });

  it('texte ambigu ou inconnu bloque', () => {
    const r = parse('Kevin fait la permanence de 9h');
    expect(r.problems.some((p) => p.kind === 'unknown-person')).toBe(true);
    const r2 = parse('blabla quelconque');
    expect(r2.events).toHaveLength(0);
    expect(r2.problems.length).toBeGreaterThan(0);
  });

  it('CPE absente, déplacement de repas, régénération', () => {
    expect(parse('la CPE est absente').events[0].type).toBe('cpeAbsent');
    expect(parse('Camille peut déplacer son repas').events[0]).toMatchObject({ type: 'mealMove', person: 'camille' });
    expect(parse('régénérer à partir de 10h').events[0]).toMatchObject({ type: 'regenerateFrom', at: 600 });
  });

  it('affectation à une permanence par heure', () => {
    const r = parse('Bastien fait la permanence de 9h');
    expect(r.events[0]).toMatchObject({ type: 'forceRole', person: 'bastien', role: 'PERM', start: 540 });
  });

  it('interdiction de poste', () => {
    expect(parse('Camille ne fait pas de permanence').events[0]).toMatchObject({ type: 'forbidRole', role: 'PERM' });
  });

  it('remplacement passif et ajout', () => {
    expect(parse('Morgane est remplacée par Valérie').events[0]).toMatchObject({ type: 'replacement', for: 'morgane', personId: 'valerie' });
    expect(parse('ajouter Léa de 8h à 12h').events[0]).toMatchObject({ type: 'addPerson', name: 'Léa', start: 480, end: 720 });
  });
});

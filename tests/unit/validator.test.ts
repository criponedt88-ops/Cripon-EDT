/** Vérification indépendante : le validateur doit détecter les plannings faux. */
import { describe, expect, it } from 'vitest';
import { validatePlan, blockingIssues, issueKey } from '../../src/domain/validator';
import { buildContext } from '../../src/solver/context';
import { referenceKeys } from '../../src/solver/generate';
import { demoPeople, demoTemplate } from '../../src/demo/demoData';
import { paraText, autoParas } from '../../src/domain/roles';
import { DEFAULT_RULES, type Plan } from '../../src/domain/types';
import type { Weekday } from '../../src/domain/time';

const date = '2026-12-03';
function check(wd: Weekday, mutate: (p: Plan) => void) {
  const tpl = demoTemplate(wd);
  const plan = structuredClone(tpl.plan);
  mutate(plan);
  const people = demoPeople();
  const ctx = buildContext({ base: tpl.plan, people, date, events: [], settings: DEFAULT_RULES });
  const ref = referenceKeys({ reference: tpl.plan, people, date, settings: DEFAULT_RULES });
  return validatePlan({ plan, ctx, deficits: [], mode: 'normal', referenceKeys: ref.keys });
}

describe('validateur', () => {
  it('le modèle de référence ne produit aucune anomalie bloquante', () => {
    for (const wd of ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'] as Weekday[]) {
      expect(blockingIssues(check(wd, () => {})), wd).toEqual([]);
    }
  });

  it('détecte un bureau supprimé sans être signalé « à pourvoir »', () => {
    const issues = check('jeudi', (p) => {
      const i = p.cells.findIndex((c) => paraText(c.paras) === 'Bureau');
      p.cells.splice(i, 1);
    });
    expect(issues.some((i) => i.ruleId === 'COUVERTURE_MASQUEE' && i.severity === 'error')).toBe(true);
  });

  it('détecte une permanence confiée à la CPE en mode normal', () => {
    const issues = check('jeudi', (p) => {
      const cpe = p.columns.find((c) => c.kind === 'cpe')!;
      const free = [17 * 60 + 15, 17 * 60 + 25] as const;
      p.cells = p.cells.filter((c) => !(c.col === cpe.id && c.start < free[1] && free[0] < c.end));
      p.cells.push({ id: 'x', col: cpe.id, start: free[0], end: free[1], paras: autoParas('Permanence') });
    });
    expect(issues.some((i) => i.ruleId === 'CPE_PERMANENCE')).toBe(true);
  });

  it('détecte deux affectations simultanées', () => {
    const issues = check('jeudi', (p) => {
      const c = p.cells.find((x) => !x.dark && paraText(x.paras) === 'Bureau')!;
      p.cells.push({ ...structuredClone(c), id: 'dup', paras: autoParas('Portillon') });
    });
    expect(issues.some((i) => i.ruleId === 'CHEVAUCHEMENT')).toBe(true);
  });

  it('détecte un repas supprimé', () => {
    const issues = check('jeudi', (p) => {
      const meal = p.cells.find((c) => /^repas$/i.test(paraText(c.paras).trim()))!;
      meal.paras = autoParas('Aide bureau');
    });
    expect(issues.some((i) => i.ruleId === 'REPAS_MANQUANT')).toBe(true);
  });

  it('les clés d’anomalies sont stables', () => {
    expect(issueKey({ ruleId: 'X', start: 10, persons: ['b', 'a'] })).toBe(issueKey({ ruleId: 'X', start: 10, persons: ['a', 'b'] }));
  });
});

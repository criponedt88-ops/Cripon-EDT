/** Consignes de l'établissement (tours des cours, aide bureau, CPE, portillon puis bus) — données fictives. */
import { describe, expect, it } from 'vitest';
import { applyHouseRules, cpePriority, fillerPolicy, isTourDesCours, renameCours } from '../../src/domain/houseRules';
import { autoParas, paraText, parseLabel } from '../../src/domain/roles';
import { buildContext, fillerPieces } from '../../src/solver/context';
import { validatePlan } from '../../src/domain/validator';
import { referenceKeys } from '../../src/solver/generate';
import { demoPeople, demoTemplate, DEMO_TEMPLATES } from '../../src/demo/demoData';
import { DEFAULT_RULES, type Plan } from '../../src/domain/types';
import { parseTime } from '../../src/domain/time';
import { cellsOf, ev, run, textOf } from '../solver/helpers';

const t = (s: string) => parseTime(s)!;

describe('renommage des tours de cour', () => {
  it('« Tour de cour 1 / 2 » devient « Tours des cours »', () => {
    expect(renameCours('Tours de cour 2')).toBe('Tours des cours');
    expect(renameCours('Tour de cour1 et vigilance toilettes')).toBe('Tours des cours et vigilance toilettes');
    expect(renameCours('Portillon et surveillance cour 1')).toBe('Portillon et surveillance des cours');
    expect(renameCours('Fermeture des portes puis tours de cour 2')).toBe('Fermeture des portes puis tours des cours');
    expect(renameCours('Tours de cour 1 puis tours de cour 2')).toBe('Tours des cours');
    expect(renameCours('Mise en rang cour côté VS')).toBe('Mise en rang cour côté VS');
  });

  it('les modèles de démonstration ne contiennent plus de cour 1 / 2', () => {
    for (const tpl of DEMO_TEMPLATES) {
      for (const c of tpl.plan.cells) expect(paraText(c.paras), tpl.weekday).not.toMatch(/cours? ?[12]\b/i);
    }
  });

  it('un tour des cours reste reconnu comme tel', () => {
    expect(isTourDesCours(parseLabel('Tours des cours').roles)).toBe(true);
    expect(isTourDesCours(parseLabel('Tours des cours et vigilance toilettes').roles)).toBe(true);
    expect(isTourDesCours(parseLabel('Portillon et cour côté VS').roles)).toBe(false);
  });
});

describe('portillon puis bus à 16h', () => {
  it('est remplacé par « Bus » à l’import', () => {
    const plan: Plan = {
      title: 'x', weekday: 'jeudi', notes: [],
      columns: [{ id: 'c1', header: 'ALEX', personId: 'alex', kind: 'aed' }],
      rows: [{ id: 'r1', start: t('15h55'), end: t('16h10'), label: '15h55-16h10' }],
      cells: [{ id: 'x', col: 'c1', start: t('15h55'), end: t('16h10'), paras: autoParas('Portillon puis Bus') }],
    };
    const out = applyHouseRules(plan);
    expect(paraText(out.plan.cells[0].paras)).toBe('Bus');
    expect(out.changes.length).toBe(1);
    expect(applyHouseRules(out.plan).changes).toEqual([]);
  });
});

describe('aide bureau et gestion des entrées-sorties', () => {
  const none = { aide: 0, gestion: 0 };
  it('jamais entre 11h05 et 11h45 ni entre 12h05 et 12h10', () => {
    expect(fillerPolicy(t('11h10'), t('11h45'), none)).toBeNull();
    expect(fillerPolicy(t('12h05'), t('12h10'), none)).toBeNull();
  });
  it('aide bureau de 11h45 à 12h05 pour qui n’a pas de poste', () => {
    expect(fillerPolicy(t('11h45'), t('12h05'), { aide: 3, gestion: 0 })).toBe('AIDE_BUREAU');
  });
  it('pas d’aide bureau le midi, mais complément des tours des cours', () => {
    expect(fillerPolicy(t('12h45'), t('13h20'), { ...none, cours: 2 })).toBeNull();
    expect(fillerPolicy(t('12h45'), t('13h20'), { ...none, cours: 1 })).toBe('COUR');
  });
  it('récréation : complète avec vigilance toilettes si personne ne l’assure', () => {
    expect(fillerPolicy(t('9h55'), t('10h05'), { ...none, cours: 1, toilettes: 0 })).toBe('COUR_TOILETTES');
    expect(fillerPolicy(t('9h55'), t('10h05'), { ...none, cours: 1, toilettes: 1 })).toBe('COUR');
  });
  it('une mission d’aide bureau est coupée hors des plages interdites', () => {
    expect(fillerPieces(['AIDE_BUREAU'], t('11h10'), t('12h05'))).toEqual([[t('11h45'), t('12h05')]]);
    expect(fillerPieces(['AIDE_BUREAU'], t('10h10'), t('11h00'))).toBeNull();
    expect(fillerPieces(['GESTION'], t('11h00'), t('11h45'))).toEqual([[t('11h00'), t('11h05')]]);
  });
});

describe('CPE', () => {
  const prio = (text: string, a: string, b: string, perm = false) => cpePriority(parseLabel(text).roles, t(a), t(b), { permAllowed: perm });
  it('jamais de passage cantine', () => {
    expect(prio('Passage DP', '11h45', '13h30')).toBeNull();
    expect(prio('Surveillance réfectoire', '12h10', '12h45')).toBeNull();
  });
  it('priorités : portillons, tours des cours du midi, bureau 11h-11h45, permanence en dernier recours', () => {
    expect(prio('Portillon', '9h55', '10h10')).toBe(1);
    expect(prio('Tours des cours', '12h45', '13h20')).toBe(2);
    expect(prio('Tours des cours', '9h55', '10h05')).toBeNull();
    expect(prio('Bureau', '11h00', '11h45')).toBe(3);
    expect(prio('Bureau', '13h45', '15h55')).toBeNull();
    expect(prio('Permanence', '10h10', '11h05')).toBeNull();
    expect(prio('Permanence', '10h10', '11h05', true)).toBe(5);
  });
});

describe('validateur : consignes', () => {
  const date = '2026-12-03';
  function check(mutate: (p: Plan) => void) {
    const tpl = demoTemplate('jeudi');
    const plan = structuredClone(tpl.plan);
    mutate(plan);
    const people = demoPeople();
    const ctx = buildContext({ base: tpl.plan, people, date, events: [], settings: DEFAULT_RULES });
    const ref = referenceKeys({ reference: tpl.plan, people, date, settings: DEFAULT_RULES });
    return validatePlan({ plan, ctx, deficits: [], mode: 'normal', referenceKeys: ref.keys });
  }
  const free = (p: Plan, col: string, a: number, b: number) => (p.cells = p.cells.filter((c) => !(c.col === col && c.start < b && a < c.end)));

  it('signale une aide bureau entre 11h05 et 11h45', () => {
    const issues = check((p) => {
      const col = p.columns.find((c) => c.kind === 'aed')!.id;
      free(p, col, t('11h10'), t('11h40'));
      p.cells.push({ id: 'ab', col, start: t('11h10'), end: t('11h40'), paras: autoParas('Aide bureau') });
    });
    expect(issues.some((i) => i.ruleId === 'FILLER_INTERDIT')).toBe(true);
  });

  it('signale un passage cantine confié à la CPE', () => {
    const issues = check((p) => {
      const col = p.columns.find((c) => c.kind === 'cpe')!.id;
      free(p, col, t('12h10'), t('12h40'));
      p.cells.push({ id: 'dp', col, start: t('12h10'), end: t('12h40'), paras: autoParas('Passage DP') });
    });
    expect(issues.some((i) => i.ruleId === 'CPE_CANTINE' && i.severity === 'error')).toBe(true);
  });

  it('signale un portillon puis bus à 16h', () => {
    const issues = check((p) => {
      const col = p.columns.find((c) => c.kind === 'aed')!.id;
      free(p, col, t('15h55'), t('16h10'));
      p.cells.push({ id: 'pb', col, start: t('15h55'), end: t('16h10'), paras: autoParas('Portillon puis Bus') });
    });
    expect(issues.some((i) => i.ruleId === 'PORTILLON_BUS')).toBe(true);
  });
});

describe('génération : consignes respectées', () => {
  it('absence d’un AED : ni passage cantine CPE, ni aide bureau sur les plages interdites', async () => {
    const people = demoPeople();
    const aed = people.find((p) => p.kind === 'aed' && p.hours.jeudi)!;
    const out = await run('jeudi', [ev({ type: 'absence', person: aed.id, allDay: true })]);
    expect(out.solutions.length).toBeGreaterThan(0);
    for (const s of out.solutions) {
      for (const c of cellsOf(s.plan, 'cpe')) expect(textOf(c), s.id).not.toMatch(/passage dp|réfectoire|cantine/i);
      for (const c of s.plan.cells) {
        const roles = parseLabel(textOf(c)).roles;
        if (!roles.length || !roles.every((r) => r === 'AIDE_BUREAU' || r === 'GESTION')) continue;
        const bad = [[t('11h05'), t('11h45')], [t('12h05'), t('12h10')]].some(([a, b]) => c.start < b && a < c.end);
        expect(bad, `${s.id} ${textOf(c)} ${c.start}-${c.end}`).toBe(false);
      }
      expect(s.issues.filter((i) => ['CPE_CANTINE', 'CPE_POSTE', 'PORTILLON_BUS'].includes(i.ruleId))).toEqual([]);
    }
  }, 120000);
});

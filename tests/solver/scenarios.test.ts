import { describe, expect, it } from 'vitest';
import { WEEKDAYS } from '../../src/domain/time';
import { demoTemplate } from '../../src/demo/demoData';
import { blockingIssues } from '../../src/domain/validator';
import { parseLabel } from '../../src/domain/roles';
import { cellsOf, ev, run, textOf } from './helpers';

describe('scénarios de recette (données fictives)', () => {
  it('référence sans événement : identique au modèle sur les 5 jours', async () => {
    for (const wd of WEEKDAYS) {
      const r = await run(wd, []);
      expect(r.solutions).toHaveLength(1);
      const s = r.solutions[0];
      expect(s.status).toBe('reference');
      expect(s.plan).toEqual(demoTemplate(wd).plan);
    }
  });

  it('absence simple : absent retiré, bureau du matin à un AED ou déficit unique, jamais la CPE', async () => {
    const r = await run('lundi', [ev({ type: 'absence', person: 'bastien', allDay: true })]);
    expect(r.blocked).toBe(false);
    expect(r.solutions.length).toBeGreaterThanOrEqual(1);
    for (const s of r.solutions) {
      expect(s.plan.columns.some((c) => c.personId === 'bastien')).toBe(false);
      expect(blockingIssues(s.issues)).toEqual([]);
      const bureau = s.plan.cells.filter((c) => !c.dark && parseLabel(textOf(c)).roles.includes('BUREAU') && c.start <= 465);
      const deficit = s.deficits.filter((d) => d.roles.includes('BUREAU') && d.start <= 465);
      expect(bureau.length + deficit.length).toBe(1);
      for (const b of bureau) expect(s.plan.columns.find((c) => c.id === b.col)?.kind).not.toBe('cpe');
    }
  });

  it('absence double : solution vérifiée, déficits visibles', async () => {
    const r = await run('mardi', [ev({ type: 'absence', person: 'camille', allDay: true }), ev({ type: 'absence', person: 'valerie', allDay: true })]);
    const s = r.solutions[0] ?? r.extreme[0];
    expect(s).toBeTruthy();
    expect(blockingIssues(s.issues)).toEqual([]);
    expect(s.stats.mandatoryMissing).toBeGreaterThan(0);
    expect(s.plan.columns.some((c) => c.header === 'À POURVOIR')).toBe(true);
  });

  it('retard 8h17 et départ 14h20 : affectations bornées à la minute', async () => {
    const r = await run('lundi', [ev({ type: 'arrival', person: 'morgan', at: 497 }), ev({ type: 'departure', person: 'morgane', at: 860 })]);
    for (const s of r.solutions) {
      expect(blockingIssues(s.issues)).toEqual([]);
      for (const c of cellsOf(s.plan, 'morgan')) if (!c.dark) expect(c.start).toBeGreaterThanOrEqual(497);
      for (const c of cellsOf(s.plan, 'morgane')) if (!c.dark) expect(c.end).toBeLessThanOrEqual(860);
      expect(s.plan.rows.some((row) => row.start === 497 || row.end === 497)).toBe(true);
    }
  });

  it('remplaçant : hérite du modèle de l’absent', async () => {
    const r = await run('jeudi', [ev({ type: 'absence', person: 'morgan', allDay: true }), ev({ type: 'replacement', for: 'morgan', name: 'Léa' })]);
    const s = r.solutions[0];
    expect(blockingIssues(s.issues)).toEqual([]);
    const col = s.plan.columns.find((c) => c.header.startsWith('LÉA'));
    expect(col).toBeTruthy();
    expect(s.stats.mandatoryMissing).toBe(0);
    expect(s.stats.aedChangedMinutes).toBe(0);
  });

  it('mercredi : colonne commune, identité choisie', async () => {
    const r = await run('mercredi', [ev({ type: 'identity', person: 'morgane' }), ev({ type: 'departure', person: 'bastien', at: 690 })]);
    const s = r.solutions[0];
    expect(s.plan.columns.some((c) => c.personId === 'morgane')).toBe(true);
    expect(blockingIssues(s.issues)).toEqual([]);
  });

  it('permanences : jamais successives, au plus 3 en mode normal', async () => {
    const r = await run('vendredi', [ev({ type: 'absence', person: 'morgane', allDay: true })]);
    for (const s of r.solutions) {
      for (const [pid, nb] of Object.entries(s.stats.permsByPerson)) {
        expect(nb, pid).toBeLessThanOrEqual(3);
      }
      expect(s.issues.filter((i) => i.ruleId === 'PERM_SUCCESSIVES' && !i.inReference)).toEqual([]);
    }
  });

  it('liens A/B et infirmerie conservés', async () => {
    const r = await run('lundi', [ev({ type: 'departure', person: 'camille', at: 600 })]);
    for (const s of r.solutions) expect(s.issues.filter((i) => i.ruleId.startsWith('LIEN_') && !i.inReference)).toEqual([]);
  });

  it('CPE absente : aucune affectation hors horaire, déficits affichés', async () => {
    const r = await run('lundi', [ev({ type: 'cpeAbsent' }), ev({ type: 'absence', person: 'morgan', allDay: true })]);
    const all = [...r.solutions, ...r.extreme];
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      expect(blockingIssues(s.issues)).toEqual([]);
      const cpeCells = s.plan.cells.filter((c) => c.col === 'col_cpe' && !c.dark);
      expect(cpeCells).toEqual([]);
    }
  });

  it('mode extrême : proposé seulement avec concessions si moins de déficits', async () => {
    const r = await run('jeudi', [ev({ type: 'absence', person: 'camille', allDay: true }), ev({ type: 'absence', person: 'bastien', allDay: true })]);
    for (const x of r.extreme) {
      expect(x.mode).toBe('extreme');
      expect(x.stats.mandatoryMissing).toBeLessThan(Math.min(...r.solutions.map((s) => s.stats.mandatoryMissing)));
      expect(blockingIssues(x.issues)).toEqual([]);
    }
  });

  it('régénération à 10h : le passé est conservé', async () => {
    const base = demoTemplate('lundi').plan;
    const r = await run('lundi', [ev({ type: 'departure', person: 'camille', at: 660 }), ev({ type: 'regenerateFrom', at: 600 })], { base });
    const s = r.solutions[0];
    for (const pid of ['morgan', 'morgane', 'bastien']) {
      const before = cellsOf(base, pid).filter((c) => c.end <= 600 && !c.dark).map((c) => `${c.start}-${c.end}:${textOf(c)}`);
      const after = cellsOf(s.plan, pid).filter((c) => c.end <= 600 && !c.dark).map((c) => `${c.start}-${c.end}:${textOf(c)}`);
      expect(after).toEqual(before);
    }
  });

  it('verrou incompatible avec une absence : conflit explicite, pas de déplacement silencieux', async () => {
    const base = demoTemplate('lundi').plan;
    const col = base.columns.find((c) => c.personId === 'morgan')!;
    const cell = base.cells.find((c) => c.col === col.id && !c.dark && c.start >= 600)!;
    cell.locked = true;
    const r = await run('lundi', [ev({ type: 'absence', person: 'morgan', allDay: true })], { base });
    expect(r.blocked).toBe(true);
    expect(r.conflicts.some((c) => c.action === 'unlock')).toBe(true);
  });

  it('comparateur : deux solutions distinctes si possible', async () => {
    const r = await run('mardi', [ev({ type: 'departure', person: 'bastien', at: 900 })]);
    if (r.solutions.length === 2) {
      expect(JSON.stringify(r.solutions[0].plan.cells)).not.toEqual(JSON.stringify(r.solutions[1].plan.cells));
    } else expect(r.notes.join(' ')).toMatch(/alternative/);
  });

  it('délai très court : statut non optimal annoncé, jamais de résultat invalide', async () => {
    const r = await run('jeudi', [ev({ type: 'absence', person: 'valerie', allDay: true })], { settings: { solverTimeoutProfile: 0.01, solverTimeoutTotal: 0.02 } });
    for (const s of r.solutions) {
      expect(['optimal', 'feasible']).toContain(s.status);
      expect(blockingIssues(s.issues)).toEqual([]);
    }
  });
});

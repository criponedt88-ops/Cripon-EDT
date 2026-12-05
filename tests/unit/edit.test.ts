import { describe, expect, it } from 'vitest';
import * as E from '../../src/domain/edit';
import { paraText } from '../../src/domain/roles';
import { demoTemplate } from '../../src/demo/demoData';
import type { Plan } from '../../src/domain/types';

const base = (): Plan => structuredClone(demoTemplate('jeudi').plan);
const colOf = (p: Plan, i: number) => p.columns[i].id;
const firstCell = (p: Plan, col: string) => p.cells.filter((c) => c.col === col && !c.dark).sort((a, b) => a.start - b.start)[0];

describe('édition manuelle', () => {
  it('modifie le texte, marque la case en attente puis la verrouille', () => {
    let p = base();
    const c = firstCell(p, colOf(p, 1));
    p = E.setCellText(p, c.id, 'Permanence');
    const c2 = p.cells.find((x) => x.id === c.id)!;
    expect(paraText(c2.paras)).toBe('Permanence');
    expect(c2.pending).toBe(true);
    expect(c2.paras[0].runs.some((r) => r.highlight === 'cyan')).toBe(true);
    p = E.validateCell(p, c.id);
    expect(p.cells.find((x) => x.id === c.id)!.locked).toBe(true);
    expect(() => E.setCellText(p, c.id, 'Bureau')).toThrow(E.EditError);
    p = E.unlockCell(p, c.id);
    expect(() => E.setCellText(p, c.id, 'Bureau')).not.toThrow();
  });

  it('scinde puis refusionne une case', () => {
    let p = base();
    const c = p.cells.find((x) => !x.dark && x.end - x.start >= 30)!;
    const at = c.start + 15;
    p = E.splitCell(p, c.id, at);
    const parts = p.cells.filter((x) => x.col === c.col && (x.start === c.start || x.start === at)).sort((a, b) => a.start - b.start);
    expect(parts.map((x) => [x.start, x.end])).toEqual([
      [c.start, at],
      [at, c.end],
    ]);
    expect(p.rows.some((r) => r.start === at)).toBe(true);
    p = E.mergeCells(p, parts[0].id, parts[1].id);
    const merged = p.cells.find((x) => x.col === c.col && x.start === c.start)!;
    expect(merged.end).toBe(c.end);
    expect(() => E.splitCell(p, merged.id, c.end + 5)).toThrow(/comprise/);
  });

  it('refuse la fusion de deux personnes ou de cases non contiguës', () => {
    const p = base();
    const a = firstCell(p, colOf(p, 1));
    const b = firstCell(p, colOf(p, 2));
    expect(() => E.mergeCells(p, a.id, b.id)).toThrow(/différentes/);
    const cs = p.cells.filter((x) => x.col === a.col).sort((x, y) => x.start - y.start);
    const far = cs.find((x) => x.start > a.end)!;
    expect(() => E.mergeCells(p, a.id, far.id)).toThrow(/contiguës/);
  });

  it('détecte les chevauchements lors d’un ajout, d’un déplacement ou d’un changement d’horaire', () => {
    const p = base();
    const c = firstCell(p, colOf(p, 1));
    expect(() => E.addCell(p, c.col, c.start, c.end, 'Bureau')).toThrow(/Chevauchement/);
    expect(() => E.moveCell(p, c.id, colOf(p, 2))).toThrow(/occupée|Échanger/);
    const next = p.cells.filter((x) => x.col === c.col && x.start >= c.end).sort((a, b) => a.start - b.start)[0];
    expect(() => E.setCellTimes(p, c.id, c.start, next.end)).toThrow(/Chevauchement/);
    expect(() => E.setCellTimes(p, c.id, c.end, c.start)).toThrow(/incohérents/);
  });

  it('échange deux cases et annule / rétablit', () => {
    const p0 = base();
    const a = firstCell(p0, colOf(p0, 1));
    const b = p0.cells.find((x) => x.col === colOf(p0, 2) && x.start === a.start && !x.dark)!;
    let h = E.historyInit(p0);
    h = E.historyPush(h, E.swapCells(h.present, a.id, b.id), 'échange');
    expect(paraText(h.present.cells.find((x) => x.id === a.id)!.paras)).toBe(paraText(b.paras));
    h = E.undo(h);
    expect(h.present).toBe(p0);
    h = E.redo(h);
    expect(paraText(h.present.cells.find((x) => x.id === a.id)!.paras)).toBe(paraText(b.paras));
    expect(h.journal.map((j) => j.action)).toEqual(['échange', 'Annuler', 'Rétablir']);
  });

  it('valide toutes les cases en attente', () => {
    let p = base();
    const c = firstCell(p, colOf(p, 1));
    p = E.setCellText(p, c.id, 'Aide bureau');
    expect(p.cells.some((x) => x.pending)).toBe(true);
    p = E.validateAll(p);
    expect(p.cells.some((x) => x.pending)).toBe(false);
  });

  it('copie / colle et ajoute une case dans un créneau libre', () => {
    let p = base();
    const a = firstCell(p, colOf(p, 1));
    const b = firstCell(p, colOf(p, 2));
    p = E.pasteInto(p, b.id, a.paras);
    expect(paraText(p.cells.find((x) => x.id === b.id)!.paras)).toBe(paraText(a.paras));
    p = E.deleteCell(p, a.id);
    p = E.addCell(p, a.col, a.start, a.end, 'Bureau');
    expect(p.cells.some((x) => x.col === a.col && x.start === a.start && paraText(x.paras) === 'Bureau')).toBe(true);
  });
});

describe('glisser-déposer : intervertir sur une plage horaire', () => {
  /** Deux colonnes sans case sombre sur une même plage commune. */
  function pairWithCommonRange(p: Plan) {
    const aeds = p.columns.filter((c) => c.kind === 'aed' && c.personId);
    for (const a of aeds)
      for (const b of aeds) {
        if (a.id === b.id) continue;
        const cell = p.cells
          .filter((c) => c.col === a.id && !c.dark && c.end - c.start >= 30)
          .find((c) => !p.cells.some((x) => (x.col === a.id || x.col === b.id) && x.dark && x.start < c.end && c.start < x.end));
        if (cell) return { a: a.id, b: b.id, cell };
      }
    throw new Error('aucune paire');
  }
  const texts = (p: Plan, col: string, s: number, e: number) =>
    p.cells.filter((c) => c.col === col && c.start < e && s < c.end).sort((x, y) => x.start - y.start).map((c) => `${Math.max(c.start, s)}-${Math.min(c.end, e)}:${paraText(c.paras)}`);

  it('intervertit les créneaux des deux personnes sur les mêmes horaires', () => {
    const p = base();
    const { a, b, cell } = pairWithCommonRange(p);
    const beforeA = texts(p, a, cell.start, cell.end);
    const beforeB = texts(p, b, cell.start, cell.end);
    const q = E.swapRange(p, a, b, cell.start, cell.end);
    expect(texts(q, b, cell.start, cell.end)).toEqual(beforeA);
    expect(texts(q, a, cell.start, cell.end)).toEqual(beforeB);
    // en dehors de la plage, rien ne change
    expect(texts(q, a, 0, cell.start)).toEqual(texts(p, a, 0, cell.start));
    expect(texts(q, b, cell.end, 24 * 60)).toEqual(texts(p, b, cell.end, 24 * 60));
    // aucun chevauchement
    for (const col of [a, b]) {
      const cs = q.cells.filter((c) => c.col === col).sort((x, y) => x.start - y.start);
      for (let i = 0; i < cs.length - 1; i++) expect(cs[i].end).toBeLessThanOrEqual(cs[i + 1].start);
    }
  });

  it('coupe une case pour ne déplacer qu’une partie (sélection à la molette)', () => {
    const p = base();
    const { a, b, cell } = pairWithCommonRange(p);
    const mid = cell.start + 15;
    const q = E.swapRange(p, a, b, cell.start, mid);
    const rest = q.cells.find((c) => c.col === a && c.start === mid && c.end === cell.end)!;
    expect(paraText(rest.paras)).toBe(paraText(cell.paras));
    expect(q.cells.some((c) => c.col === b && c.start === cell.start && c.end === mid && paraText(c.paras) === paraText(cell.paras))).toBe(true);
  });

  it('refuse un échange avec une personne hors service sur la plage', () => {
    const p = base();
    const dark = p.cells.find((c) => c.dark && p.columns.find((x) => x.id === c.col)?.kind === 'aed')!;
    const other = p.columns.find((c) => c.kind === 'aed' && c.id !== dark.col)!;
    expect(() => E.swapRange(p, other.id, dark.col, dark.start, dark.end)).toThrow(/hors service/);
  });

  it('renomme une colonne', () => {
    const p = base();
    const col = colOf(p, 1);
    const q = E.renameColumn(p, col, 'REMPLAÇANT');
    expect(q.columns.find((c) => c.id === col)!.header).toBe('REMPLAÇANT');
    expect(() => E.renameColumn(p, col, '  ')).toThrow(E.EditError);
  });
});

describe('absences : créneaux non assurés', () => {
  it('met en évidence les créneaux de l’absent, puis plus après échange', async () => {
    const { uncoveredCells } = await import('../../src/domain/absences');
    const { demoPeople } = await import('../../src/demo/demoData');
    const people = demoPeople();
    let p = base();
    const col = p.columns.find((c) => c.kind === 'aed' && c.personId && !c.candidates)!;
    const events = [{ id: 'f_abs', type: 'absence' as const, person: col.personId!, allDay: true as const }];
    const before = uncoveredCells(p, events, people);
    const own = p.cells.filter((c) => c.col === col.id && !c.dark && c.paras.length);
    expect(before.size).toBe(own.length);
    // départ à 12h : seuls les créneaux de l'après-midi
    const dep = uncoveredCells(p, [{ id: 'f_dep', type: 'departure', person: col.personId!, at: 12 * 60 }], people);
    expect(dep.size).toBe(own.filter((c) => c.end > 12 * 60).length);
    // un créneau glissé vers une autre personne n'est plus « non assuré »
    const target = p.columns.find((c) => c.kind === 'aed' && c.id !== col.id && !c.candidates)!;
    const cell = own.find((c) => !p.cells.some((x) => x.col === target.id && x.dark && x.start < c.end && c.start < x.end))!;
    p = E.swapRange(p, col.id, target.id, cell.start, cell.end);
    const after = uncoveredCells(p, events, people);
    expect([...after].some((id) => { const c = p.cells.find((x) => x.id === id)!; return c.col === target.id; })).toBe(false);
  });
});

describe('sélection multiple et touche Suppr', () => {
  const at = (p: Plan, col: string, t: number) => p.cells.find((c) => c.col === col && c.start <= t && t < c.end);
  it('vide plusieurs blocs, en coupant les cases qui débordent, sans toucher aux cases sombres', () => {
    const p = base();
    const [a, b] = p.columns.filter((c) => c.kind === 'aed').map((c) => c.id);
    const cell = p.cells.find((c) => c.col === a && !c.dark && c.end - c.start >= 30)!;
    const dark = p.cells.find((c) => c.dark)!;
    const q = E.clearRanges(p, [
      { col: a, start: cell.start, end: cell.start + 15 },
      { col: b, start: 8 * 60, end: 9 * 60 },
      { col: dark.col, start: dark.start, end: dark.end },
    ]);
    expect(at(q, a, cell.start)).toBeUndefined();
    expect(paraText(at(q, a, cell.start + 15)!.paras)).toBe(paraText(cell.paras));
    expect(q.cells.some((c) => c.col === b && !c.dark && c.start < 9 * 60 && 8 * 60 < c.end)).toBe(false);
    expect(q.cells.some((c) => c.id === dark.id && c.dark)).toBe(true);
  });

  it('glisse plusieurs plages de colonnes différentes vers une même personne', () => {
    const p = base();
    const morgan = 'col_morgan';
    const valerie = 'col_valerie';
    const camille = 'col_camille';
    // MORGAN 7h40-9h00 (bureau) et VALÉRIE 10h10-11h05 (permanence) → CAMILLE
    const q = E.swapRanges(p, [
      { from: morgan, to: camille, start: 7 * 60 + 40, end: 9 * 60 },
      { from: valerie, to: camille, start: 10 * 60 + 10, end: 11 * 60 + 5 },
    ]);
    expect(paraText(at(q, camille, 8 * 60)!.paras)).toBe('Bureau');
    expect(paraText(at(q, camille, 10 * 60 + 30)!.paras)).toBe('Permanence');
    expect(paraText(at(q, morgan, 8 * 60 + 10)!.paras)).toBe('Aide bureau');
    // deux plages aux mêmes heures vers la même personne : refusé
    expect(() =>
      E.swapRanges(p, [
        { from: morgan, to: camille, start: 8 * 60, end: 9 * 60 },
        { from: valerie, to: camille, start: 9 * 60, end: 9 * 60 + 30 },
        { from: 'col_morgane', to: camille, start: 8 * 60 + 30, end: 8 * 60 + 45 },
      ]),
    ).toThrow(/se chevauchent/);
  });
});

describe('colonne « À pourvoir »', () => {
  it('s’ajoute une seule fois, reçoit des créneaux par glisser-déposer et se retire avec ses cases', () => {
    const p0 = base();
    const p1 = E.addAPourvoir(p0);
    expect(p1.columns.at(-1)).toMatchObject({ id: 'col_apourvoir', header: 'À POURVOIR', personId: null });
    expect(E.addAPourvoir(p1)).toBe(p1);
    const src = p1.cells.find((c) => !c.dark && c.col !== 'col_apourvoir')!;
    const p2 = E.swapRange(p1, src.col, 'col_apourvoir', src.start, src.end);
    const moved = p2.cells.filter((c) => c.col === 'col_apourvoir');
    expect(moved.map((c) => paraText(c.paras))).toEqual([paraText(src.paras)]);
    const p3 = E.removeColumn(p2, 'col_apourvoir');
    expect(p3.columns.some((c) => c.id === 'col_apourvoir')).toBe(false);
    expect(p3.cells.some((c) => c.col === 'col_apourvoir')).toBe(false);
    expect(p0.columns.some((c) => c.id === 'col_apourvoir')).toBe(false); // pas d'effet de bord
  });
});

describe('nouvelle personne dans le planning de base', () => {
  it('ajoute sa colonne avant la CPE, grisée en dehors de ses horaires', () => {
    const p0 = base();
    const p1 = E.addPersonColumn(p0, { id: 'dominique', name: 'Dominique' }, { start: 9 * 60, end: 12 * 60 });
    const i = p1.columns.findIndex((c) => c.id === 'col_dominique');
    expect(p1.columns[i]).toMatchObject({ header: 'DOMINIQUE', kind: 'aed', personId: 'dominique' });
    expect(p1.columns[i + 1].kind).toBe('cpe');
    const cells = p1.cells.filter((c) => c.col === 'col_dominique');
    expect(cells.every((c) => c.dark)).toBe(true);
    expect(cells.some((c) => c.end === 9 * 60)).toBe(true);
    expect(cells.some((c) => c.start === 12 * 60)).toBe(true);
    expect(p1.rows.some((r) => r.start === 9 * 60) && p1.rows.some((r) => r.start === 12 * 60)).toBe(true);
    expect(E.addPersonColumn(p1, { id: 'dominique', name: 'Dominique' }, { start: 9 * 60, end: 12 * 60 })).toBe(p1);
    expect(() => E.addPersonColumn(p0, { id: 'x', name: 'X' }, { start: 600, end: 500 })).toThrow();
  });
});

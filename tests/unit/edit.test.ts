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

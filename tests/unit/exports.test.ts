import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { exportFileName } from '../../src/exports/common';
import { exportWord } from '../../src/exports/word';
import { exportPdf } from '../../src/exports/pdf';
import { demoTemplate } from '../../src/demo/demoData';
import { rebuildAPourvoir } from '../../src/solver/assemble';

describe('exports', () => {
  it('nomme les fichiers « EDT - Jour date »', () => {
    expect(exportFileName('2026-12-03', 'docx')).toBe('EDT - Jeudi 3 décembre 2026.docx');
    expect(exportFileName('2027-01-04', 'pdf')).toBe('EDT - Lundi 4 janvier 2027.pdf');
  });

  it('Word : fusions verticales, surlignages, cases sombres, titre', async () => {
    const plan = demoTemplate('jeudi').plan;
    const blob = await exportWord(plan, { date: '2026-12-03', hideAPourvoir: false });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('w:vMerge');
    expect(xml).toContain('w:highlight w:val="cyan"');
    expect(xml).toMatch(/w:fill="(262626|000000)"/);
    expect(xml).toContain('JEUDI 3 DÉCEMBRE 2026');
    expect(xml).toContain('Bureau');
  });

  it('Word : la colonne « À pourvoir » peut être masquée', async () => {
    const plan = rebuildAPourvoir(structuredClone(demoTemplate('jeudi').plan), [
      { missionId: 'm1', label: 'Permanence', roles: ['PERM'], start: 600, end: 660, mandatory: true },
    ]);
    const shown = await (await JSZip.loadAsync(await (await exportWord(plan, { date: '2026-12-03', hideAPourvoir: false })).arrayBuffer())).file('word/document.xml')!.async('string');
    const hidden = await (await JSZip.loadAsync(await (await exportWord(plan, { date: '2026-12-03', hideAPourvoir: true })).arrayBuffer())).file('word/document.xml')!.async('string');
    expect(shown).toMatch(/POURVOIR/i);
    expect(hidden).not.toMatch(/POURVOIR/i);
  });

  it('PDF : document valide', async () => {
    const blob = exportPdf(demoTemplate('vendredi').plan, { date: '2026-12-04', hideAPourvoir: false });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(5000);
  });
});

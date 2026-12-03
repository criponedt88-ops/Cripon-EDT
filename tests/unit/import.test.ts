// @vitest-environment jsdom
/** Import Word sur un document FICTIF (tests/fixtures/jeudi.fictif.docx, généré par npm run fixtures). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readDocx } from '../../src/import/docxParser';
import { normalizeDocument, detectWeekday, findPerson, isDarkFill } from '../../src/import/normalizer';
import { paraText } from '../../src/domain/roles';
import { demoPeople } from '../../src/demo/demoData';

const buf = readFileSync('tests/fixtures/jeudi.fictif.docx');

describe('lecture DOCX', () => {
  it('lit le tableau, les fusions verticales, les trames et les surlignages', async () => {
    const raw = await readDocx(buf);
    expect(raw.before).toContain('JEUDI');
    expect(raw.after).toContain('Modèle fictif de test');
    expect(raw.rows.length).toBe(9);
    expect(raw.rows[2].cells[1].vMerge).toBe('restart');
    expect(raw.rows[3].cells[1].vMerge).toBe('continue');
    expect(raw.rows[1].cells[2].fill).toBe('262626');
    const perm = raw.rows[1].cells[1].paras[0].runs[0];
    expect(perm.text).toBe('Permanence');
    expect(perm.highlight).toBe('cyan');
  });

  it('refuse un fichier qui n’est pas un Word', async () => {
    await expect(readDocx(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });
});

describe('normalisation', () => {
  it('produit un modèle conforme', async () => {
    const { template, people, hours } = normalizeDocument(await readDocx(buf), 'jeudi.fictif.docx', []);
    expect(template.weekday).toBe('jeudi');
    const cols = template.plan.columns;
    expect(cols.map((c) => c.header)).toEqual(['ALEX', 'SAM', '']);
    expect(cols[2].kind).toBe('cpe');
    expect(people.map((p) => p.name)).toEqual(['Alex', 'Sam', 'CPE']);
    // fusion verticale : Bureau d'Alex 8h00-10h10
    const alex = template.plan.cells.filter((c) => c.col === cols[0].id);
    const bureau = alex.find((c) => paraText(c.paras) === 'Bureau')!;
    expect([bureau.start, bureau.end]).toEqual([480, 610]);
    // surlignage conservé
    expect(bureau.paras[0].runs[0].highlight).toBe('green');
    // cases sombres = indisponibilité
    const sam = template.plan.cells.filter((c) => c.col === cols[1].id);
    expect(sam.filter((c) => c.dark).length).toBeGreaterThan(0);
    // horaires déduits (annotation 9h45, portail 17h15)
    expect(hours.sam?.start).toBe(585);
    expect(hours.alex?.missionEnd ?? hours.alex?.end).toBeGreaterThanOrEqual(17 * 60 + 15);
    // note informative séparée
    expect(template.infoNotes.some((n) => /Principale adjointe/.test(n))).toBe(true);
  });

  it('réutilise les fiches existantes par nom exact, jamais par préfixe', () => {
    const people = demoPeople();
    expect(findPerson(people, 'MORGAN')?.id).toBe(people.find((p) => p.name === 'Morgan')!.id);
    expect(findPerson(people, 'Morg')).toBeUndefined();
    expect(findPerson(people, 'Morgane')?.name).toBe('Morgane');
  });

  it('détecte le jour et les cases sombres', () => {
    expect(detectWeekday(['EDT', 'MERCREDI 12'])).toBe('mercredi');
    expect(detectWeekday(['vendredi_1.docx'])).toBe('vendredi');
    expect(detectWeekday(['sans jour'])).toBeNull();
    expect(isDarkFill('262626')).toBe(true);
    expect(isDarkFill('FFFF00')).toBe(false);
    expect(isDarkFill(null)).toBe(false);
  });
});

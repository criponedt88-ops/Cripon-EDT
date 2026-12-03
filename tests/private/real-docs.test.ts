// @vitest-environment jsdom
/**
 * Contrôle local optionnel sur les plannings réels.
 * Les fichiers restent hors dépôt (../documents-prives) ; le test est ignoré s'ils sont absents (CI).
 * Aucune donnée réelle n'est écrite dans le dépôt ni dans un instantané.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDocx } from '../../src/import/docxParser';
import { normalizeDocument } from '../../src/import/normalizer';
import type { Person } from '../../src/domain/types';

const DIR = join(__dirname, '../../../documents-prives');
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.toLowerCase().endsWith('.docx')) : [];

describe.skipIf(files.length === 0)('plannings réels (local uniquement)', () => {
  it('importe les cinq jours sans erreur bloquante', async () => {
    let people: Person[] = [];
    const days = new Set<string>();
    for (const f of files) {
      const raw = await readDocx(readFileSync(join(DIR, f)));
      const res = normalizeDocument(raw, f, people);
      people = [...people, ...res.people.filter((p) => !people.some((q) => q.id === p.id))];
      days.add(res.template.weekday);
      const errors = res.template.issues.filter((i) => i.level === 'error');
      expect(errors, f).toEqual([]);
      expect(res.template.plan.rows.length).toBeGreaterThan(10);
      if (process.env.SHOW_PRIVATE) {
        console.log(f, res.template.plan.rows.length, 'lignes', res.template.plan.cells.length, 'cases');
        for (const i of res.template.issues) console.log('  ', i.level, i.message);
        console.log('  horaires', JSON.stringify(res.hours));
      }
    }
    expect(days.size).toBe(5);
  });
});

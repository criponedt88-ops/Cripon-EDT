// @vitest-environment jsdom
/** Génération sur plannings réels : local uniquement, ignoré si ../documents-prives est absent. */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import loadHighs from 'highs';
import { readDocx } from '../../src/import/docxParser';
import { normalizeDocument } from '../../src/import/normalizer';
import { generate } from '../../src/solver/generate';
import { DEFAULT_RULES, type DayTemplate, type Person } from '../../src/domain/types';
import { paraText } from '../../src/domain/roles';
import { fmtRange } from '../../src/domain/time';

const DIR = join(__dirname, '../../../documents-prives');
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.toLowerCase().endsWith('.docx')) : [];
const show = !!process.env.SHOW_PRIVATE;

describe.skipIf(files.length === 0)('génération sur plannings réels (local uniquement)', () => {
  it('absence d’un AED chaque jour : solution valide', async () => {
    const highs = await loadHighs();
    const people: Person[] = [];
    const templates: DayTemplate[] = [];
    for (const f of files) {
      const res = normalizeDocument(await readDocx(readFileSync(join(DIR, f))), f, people);
      for (const p of res.people) {
        let q = people.find((x) => x.id === p.id);
        if (!q) { q = { ...p, hours: {} }; people.push(q); }
        q.hours[res.template.weekday] = res.hours[p.id] ?? null;
      }
      templates.push(res.template);
    }
    for (const t of templates) {
      const aed = t.plan.columns.find((c) => c.kind === 'aed' && !c.candidates)!;
      const out = generate({ base: t.plan, reference: t.plan, people, date: '2026-12-03', events: [{ id: 'e1', type: 'absence', person: aed.personId!, allDay: true }], settings: DEFAULT_RULES }, highs);
      if (show) {
        console.log(`== ${t.weekday} absent=${aed.personId} ${out.elapsedMs}ms blocked=${out.blocked}`);
        for (const n of out.notes) console.log('  note:', n);
        for (const s of [...out.solutions, ...out.extreme]) {
          console.log(`  ${s.id} ${s.mode} ${s.status} manquants=${s.stats.mandatoryMissing} aed=${s.stats.aedChangedMinutes} cpe=${s.stats.cpeAddedMinutes} sec=${s.stats.secondaryMissing} perms=${JSON.stringify(s.stats.permsByPerson)}`);
          for (const d of s.deficits) console.log(`     déficit ${d.mandatory ? 'OBL' : 'sec'} ${fmtRange(d.start, d.end)} ${d.label}`);
          for (const i of s.issues.filter((x) => x.severity !== 'info')) console.log(`     ${i.severity} ${i.ruleId} ${i.message}`);
        }
        if (process.env.SHOW_PLAN) for (const s of out.solutions.slice(0, 1)) for (const c of s.plan.columns) {
          console.log('   col', c.header);
          for (const cell of s.plan.cells.filter((x) => x.col === c.id).sort((a, b) => a.start - b.start)) console.log('     ', fmtRange(cell.start, cell.end), cell.dark ? '###' : paraText(cell.paras).replace(/\n/g, ' / '), cell.pending ? '*' : '');
        }
      }
      expect(out.blocked).toBe(false);
      expect(out.solutions.length).toBeGreaterThan(0);
    }
  }, 300000);
});

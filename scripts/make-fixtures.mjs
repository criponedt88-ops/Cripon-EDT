// Écrit tests/fixtures/jeudi.fictif.docx (données fictives uniquement).
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildFictifDocx } from './fixtures-lib.mjs';
mkdirSync('tests/fixtures', { recursive: true });
writeFileSync('tests/fixtures/jeudi.fictif.docx', await buildFictifDocx());
console.log('tests/fixtures/jeudi.fictif.docx');

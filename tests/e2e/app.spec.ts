/**
 * Parcours complet sur la version de démonstration (données fictives, dépôt en mémoire),
 * servie sous /cripon-edt/ comme sur GitHub Pages.
 */
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { expect, test, type Page } from '@playwright/test';

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('dialog', (d) => d.accept());
  return errors;
}

async function login(page: Page) {
  await page.goto('./');
  await page.getByTestId('demo-login').click();
  await expect(page.getByRole('heading', { name: 'Choisir une journée' })).toBeVisible();
}

test('parcours du jour : contraintes → propositions → édition → sauvegarde → exports → historique', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-jeudi').click();
  const h1 = page.locator('h1', { hasText: /^Jeudi \d+ \S+ \d{4}$/ });
  await expect(h1).toBeVisible();
  const dayTitle = (await h1.textContent())!.trim(); // « Jeudi 10 décembre 2026 » selon la date du jour

  // fenêtre de contraintes ouverte automatiquement
  await page.getByTestId('constraints-text').fill('Morgan absent. Bastien part à 13h.');
  await expect(page.getByTestId('event-card')).toHaveCount(2);
  await page.getByTestId('generate').click();

  // comparateur : deux propositions A et B
  const cmp = page.getByTestId('comparator');
  await expect(cmp).toBeVisible({ timeout: 90_000 });
  await expect(cmp.getByText('A — Préserver la CPE')).toBeVisible();
  await expect(cmp.getByText('B — Préserver les EDT')).toBeVisible();
  await cmp.locator('[data-testid^=choose-]').first().click();
  if (await page.getByTestId('confirm-choice').isVisible()) {
    if (await page.getByTestId('accept-all-secondary').isVisible()) await page.getByTestId('accept-all-secondary').click();
    await page.getByTestId('confirm-choice').click();
  }
  await expect(page.getByText(/Proposition A appliquée/)).toBeVisible();
  await expect(page.getByTestId('validate-all')).toBeEnabled();

  // l'absent n'a plus de colonne ; colonne « À pourvoir » présente
  const tt = page.getByTestId('timetable');
  await expect(tt.locator('th', { hasText: /^MORGAN$/ })).toHaveCount(0);
  await expect(tt.locator('th', { hasText: 'À POURVOIR' })).toBeVisible();

  // édition manuelle d'une case non verrouillée + annuler / rétablir
  const cell = tt.locator('td', { hasText: 'Prise des informations' }).first();
  await cell.click();
  await page.getByTestId('cell-text').fill('Aide bureau');
  await page.getByTestId('apply-text').click();
  await expect(tt.locator('td', { hasText: 'Prise des informations' })).toHaveCount(2);
  await page.getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(tt.locator('td', { hasText: 'Prise des informations' })).toHaveCount(3);
  await page.getByRole('button', { name: 'Rétablir', exact: true }).click();
  await expect(tt.locator('td', { hasText: 'Prise des informations' })).toHaveCount(2);

  // tout valider puis sauvegarder
  await page.getByTestId('validate-all').click();
  await expect(page.getByTestId('validate-all')).toBeDisabled();
  await page.getByTestId('save').click();
  if (await page.getByTestId('exception-motif').isVisible()) await page.getByTestId('exception-motif').fill('Arbitrage CPE');
  await page.getByTestId('confirm-save').click();
  await expect(page.getByText('Version validée enregistrée.')).toBeVisible();

  // exports Word et PDF
  const [word] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-word').click()]);
  const docx = await JSZip.loadAsync(readFileSync((await word.path())!));
  const xml = await docx.file('word/document.xml')!.async('string');
  expect(xml).toContain(dayTitle.toUpperCase());
  expect(xml).toContain('w:vMerge');
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-pdf').click()]);
  expect(readFileSync((await pdf.path())!).subarray(0, 5).toString()).toBe('%PDF-');

  // historique : la version figure et se consulte
  await page.getByRole('link', { name: 'Historique' }).click();
  await page.locator('[data-testid=history-days] button').first().click();
  await expect(page.getByText('Version validée').first()).toBeVisible();
  await page.getByRole('button', { name: 'Voir' }).first().click();
  await expect(page.getByText('Contraintes saisies : Morgan absent. Bastien part à 13h.')).toBeVisible();

  // rouvrir la journée : la version enregistrée est rechargée (pas de fenêtre automatique)
  await page.getByRole('button', { name: 'Ouvrir la journée' }).click();
  await expect(page.locator('.badge', { hasText: 'Validé' })).toBeVisible();
  await expect(page.getByTestId('timetable').locator('th', { hasText: /^MORGAN$/ })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('planning habituel conservé sans imprévu', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-lundi').click();
  await page.getByTestId('use-reference').click();
  await expect(page.getByTestId('timetable')).toBeVisible();
  await expect(page.getByTestId('validate-all')).toBeDisabled();
  await expect(page.getByTestId('issues')).not.toContainText('COUVERTURE_MASQUEE');
  expect(errors).toEqual([]);
});

test('paramètres : import Word fictif, règles, diagnostic du solveur', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.goto('./#/parametres/modeles');
  await page.getByTestId('open-import').click();
  await page.getByTestId('import-file').setInputFiles('tests/fixtures/jeudi.fictif.docx');
  const wiz = page.getByTestId('import-wizard');
  await expect(wiz.getByText('Notes informatives séparées des missions')).toBeVisible();
  await expect(wiz.getByTestId('timetable').locator('th', { hasText: 'ALEX' })).toBeVisible();
  await expect(wiz.locator('select[aria-label="Jour"]')).toHaveValue('jeudi');
  await wiz.getByTestId('import-save').click();
  await expect(page.getByText('Modèle du jeudi enregistré.')).toBeVisible();
  await expect(page.getByTestId('tpl-jeudi')).toContainText('jeudi.fictif.docx');

  // la nouvelle personne existe ; l'ancien modèle reste restaurable
  await page.getByTestId('tpl-jeudi').getByRole('button', { name: 'Versions' }).click();
  await expect(page.getByRole('button', { name: 'Restaurer' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('./#/parametres/personnes');
  await expect(page.getByTestId('people-tab').locator('input[aria-label="Nom"][value="Alex"]')).toBeVisible();

  // règles
  await page.goto('./#/parametres/regles');
  await page.getByTestId('rules-save').click();
  await expect(page.getByText('Règles enregistrées.')).toBeVisible();

  // Web Worker + WebAssembly
  await page.goto('./#/parametres/diagnostic');
  await page.getByTestId('solver-test').click();
  await expect(page.getByTestId('solver-status')).toContainText('prêt', { timeout: 30_000 });
  expect(errors).toEqual([]);
});

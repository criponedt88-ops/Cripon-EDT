/**
 * Parcours complet sur la version de démonstration (données fictives, dépôt en mémoire),
 * servie sous /cripon-edt/ comme sur GitHub Pages.
 */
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

/** Centre d'une case : colonne (en-tête) × ligne horaire (libellé commençant par `time`). */
async function point(page: Page, header: RegExp, time: string) {
  const tt = page.getByTestId('timetable');
  const th = (await tt.locator('thead th', { hasText: header }).first().boundingBox())!;
  const td = (await tt.locator('td.time', { hasText: new RegExp(`^${time}`) }).first().boundingBox())!;
  return { x: th.x + th.width / 2, y: td.y + td.height / 2 };
}

async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.getByTestId('drop-target').first()).toBeVisible();
  await page.mouse.up();
}

test('parcours du jour : contraintes → glisser-déposer → remplaçant → sauvegarde → historique', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-jeudi').click();
  const h1 = page.locator('h1', { hasText: /^Jeudi \d+ \S+ \d{4}$/ });
  await expect(h1).toBeVisible();

  // fenêtre de contraintes : absences et horaires uniquement
  const dlg = page.getByTestId('constraints-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('Imprévus en français')).toHaveCount(0);
  await expect(dlg.getByText('Missions imposées')).toHaveCount(0);
  await expect(dlg.getByText('Remplaçants')).toHaveCount(0);
  await expect(dlg.getByTestId('generate')).toHaveCount(0);
  await dlg.getByTestId('absent-morgan').check();
  await dlg.getByTestId('apply-constraints').click();

  // les créneaux de l'absent sont mis en évidence ; pas de génération automatique
  const tt = page.getByTestId('timetable');
  await expect(page.getByTestId('uncovered-count')).toHaveText('14 créneau(x) non assuré(s)');
  await expect(tt.locator('td.uncovered', { hasText: /^Bureau$/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Régénérer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Comparer' })).toHaveCount(0);
  await expect(page.getByTestId('issues')).toHaveCount(0);

  // glisser le bureau 7h40-11h00 de MORGAN vers CAMILLE : les créneaux s'intervertissent
  await dragTo(page, await point(page, /^MORGAN/, '7h40'), await point(page, /^CAMILLE$/, '7h40'));
  await expect(tt.locator('td.uncovered', { hasText: /^Bureau$/ })).toHaveCount(0);
  await expect(page.getByTestId('uncovered-count')).toHaveText('21 créneau(x) non assuré(s)');
  const camilleBureau = tt.locator('td.moved', { hasText: /^Bureau$/ });
  await expect(camilleBureau).toHaveCount(1);

  // molette maintenue : sélectionner 7h40 → 9h55 dans le bureau de CAMILLE, puis le glisser vers MORGANE
  const a = await point(page, /^CAMILLE$/, '7h40');
  const b = await point(page, /^CAMILLE$/, '9h00');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up({ button: 'middle' });
  await expect(page.getByTestId('range-selection')).toBeVisible();
  await dragTo(page, { x: a.x, y: a.y + 4 }, await point(page, /^MORGANE$/, '8h00'));
  await expect(tt.locator('td.moved', { hasText: /^Bureau$/ })).toHaveCount(2); // MORGANE 7h40-9h55, CAMILLE 9h55-11h00

  // annuler / rétablir
  await page.getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(tt.locator('td.moved', { hasText: /^Bureau$/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Rétablir', exact: true }).click();
  await expect(tt.locator('td.moved', { hasText: /^Bureau$/ })).toHaveCount(2);

  // bouton « Remplacer » dans l'en-tête de l'absent : sa colonne devient celle d'un remplaçant
  await expect(page.getByTestId('replace-column')).toHaveCount(1);
  await page.getByTestId('replace-column').click();
  await page.getByTestId('rename-column').fill('REMPLAÇANT');
  await page.getByTestId('rename-column').press('Enter');
  await expect(tt.locator('thead th', { hasText: 'REMPLAÇANT' })).toBeVisible();
  await expect(page.getByTestId('uncovered-count')).toHaveCount(0);
  await expect(page.getByTestId('replace-column')).toHaveCount(0);

  // double-clic sur un autre en-tête : simple renommage
  await tt.locator('thead th', { hasText: /^CAMILLE$/ }).dblclick();
  await page.getByTestId('rename-column').fill('CAMILLE B');
  await page.getByTestId('rename-column').press('Enter');
  await expect(tt.locator('thead th', { hasText: /^CAMILLE B$/ })).toBeVisible();

  // plus de boutons Word / PDF dans la barre du jour
  await expect(page.getByTestId('export-word')).toHaveCount(0);
  await expect(page.getByTestId('export-pdf')).toHaveCount(0);

  // sauvegarder
  await page.getByTestId('save').click();
  await page.getByTestId('confirm-save').click();
  await expect(page.getByText('Version validée enregistrée.')).toBeVisible();

  // historique : un planning par journée, consultable
  await page.getByRole('link', { name: 'Historique' }).click();
  await expect(page.getByTestId('history-item')).toHaveCount(1);
  await page.getByTestId('history-item').first().locator('button').first().click();
  await expect(page.getByText('Version validée').first()).toBeVisible();
  await expect(page.getByTestId('history-constraints')).toContainText('Morgan absent(e) toute la journée');

  // rouvrir la journée : la version enregistrée est rechargée (pas de fenêtre automatique)
  await page.getByRole('button', { name: 'Ouvrir la journée' }).click();
  await expect(page.locator('.badge', { hasText: 'Validé' })).toBeVisible();
  await expect(page.getByTestId('constraints-dialog')).toHaveCount(0);
  await expect(page.getByTestId('timetable').locator('th', { hasText: 'REMPLAÇANT' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('sélection multiple avec Maj, glisser-déposer groupé et touche Suppr', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-jeudi').click();
  await page.getByTestId('absent-morgan').check();
  await page.getByTestId('apply-constraints').click();
  const tt = page.getByTestId('timetable');

  // Maj + clic : deux blocs de l'absent sélectionnés
  await tt.locator('td.uncovered', { hasText: /^Bureau$/ }).click({ modifiers: ['Shift'] });
  await tt.locator('td.uncovered', { hasText: /^Permanence$/ }).first().click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-selection')).toHaveCount(2);
  await expect(page.getByTestId('selection-bar')).toContainText('2 bloc(s)');
  // Maj + clic sur un bloc déjà sélectionné : il est retiré, puis remis
  await tt.locator('td.uncovered', { hasText: /^Permanence$/ }).first().click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-selection')).toHaveCount(1);
  await tt.locator('td.uncovered', { hasText: /^Permanence$/ }).first().click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-selection')).toHaveCount(2);

  // les deux blocs glissés ensemble vers CAMILLE
  await dragTo(page, await point(page, /^MORGAN/, '7h40'), await point(page, /^CAMILLE$/, '8h00'));
  await expect(page.getByTestId('drop-target')).toHaveCount(0);
  await expect(tt.locator('td.moved', { hasText: /^Bureau$/ })).toHaveCount(1);
  await expect(tt.locator('td.moved', { hasText: /^Permanence$/ })).toHaveCount(1);
  await expect(tt.locator('td.uncovered', { hasText: /^Bureau$/ })).toHaveCount(0);

  // Suppr : vide les blocs sélectionnés
  await expect(tt.locator('td', { hasText: /^Passage DP$/ })).toHaveCount(1);
  await tt.locator('td', { hasText: /^Passage DP$/ }).click({ modifiers: ['Shift'] });
  await tt.locator('td', { hasText: /^Fermeture des portes$/ }).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-selection')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(tt.locator('td', { hasText: /^Passage DP$/ })).toHaveCount(0);
  await expect(tt.locator('td', { hasText: /^Fermeture des portes$/ })).toHaveCount(0);
  await expect(page.getByTestId('range-selection')).toHaveCount(0);

  // une seule case cliquée puis Suppr
  await tt.locator('td', { hasText: /^Portail 17h15$/ }).click();
  await page.keyboard.press('Delete');
  await expect(tt.locator('td', { hasText: /^Portail 17h15$/ })).toHaveCount(0);
  // annuler rétablit la case
  await page.keyboard.press('Control+z');
  await expect(tt.locator('td', { hasText: /^Portail 17h15$/ })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('aucune absence : le planning habituel reste tel quel', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-lundi').click();
  await page.getByTestId('apply-constraints').click();
  await expect(page.getByTestId('timetable')).toBeVisible();
  await expect(page.getByTestId('uncovered-count')).toHaveCount(0);
  await expect(page.getByTestId('validate-all')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tout valider' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('paramètres : rubriques, personnes, ajout d’une personne', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.goto('./#/parametres/personnes');
  const tabs = page.locator('.tabs a');
  await expect(tabs).toHaveText(['Année scolaire', 'Personnes', 'Créneaux horaires', 'Postes', 'Modèles']);
  // plus d'alias ni de postes interdits
  await expect(page.getByTestId('people-tab').getByLabel('Alias')).toHaveCount(0);
  await expect(page.getByTestId('people-tab').getByLabel('Postes interdits')).toHaveCount(0);

  // ajouter une personne avec ses horaires : fiche enregistrée, colonne ajoutée au planning de base
  await page.getByTestId('add-person').click();
  const add = page.getByTestId('add-person-dialog');
  await expect(page.getByTestId('confirm-add-person')).toBeDisabled();
  await page.getByTestId('new-person-name').fill('Dominique');
  await page.getByTestId('new-mercredi-works').uncheck();
  await page.getByTestId('new-lundi-start').fill('9h00');
  await page.getByTestId('new-lundi-end').fill('12h00');
  await page.getByTestId('new-lundi-end').press('Tab');
  await page.getByTestId('confirm-add-person').click();
  await expect(add).toHaveCount(0);
  await expect(page.getByText(/Dominique ajouté\(e\)\. Colonne ajoutée au planning de base : lundi, mardi, jeudi, vendredi\./)).toBeVisible();
  await expect(page.getByTestId('people-tab').locator('input[aria-label="Nom"][value="Dominique"]')).toBeVisible();
  await expect(page.getByTestId('people-tab').getByLabel('Dominique lundi début')).toHaveValue('9h00');
  await page.goto('./#/');
  await page.getByTestId('day-lundi').click();
  await page.getByTestId('apply-constraints').click();
  await expect(page.getByTestId('timetable').locator('thead th', { hasText: /^DOMINIQUE$/ })).toBeVisible();
  expect(await page.getByTestId('timetable').locator('td.cell.dark').count()).toBeGreaterThan(1); // grisée hors 9h00-12h00
  expect(errors).toEqual([]);
});

const toMin = (v: string) => {
  const m = /^(\d{1,2})h(\d{2})?$/.exec(v.trim())!;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
};
const toTxt = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

test('paramètres : créneaux horaires, postes et couleurs, modèles (nouveau, écraser, supprimer)', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);

  // créneaux : la fin d'un créneau devient le début du suivant
  await page.goto('./#/parametres/creneaux');
  await page.getByTestId('slots-day-lundi').click();
  const rows = page.getByTestId('slot-row');
  const n0 = await rows.count();
  await page.getByTestId('slot-split-0').click();
  await expect(rows).toHaveCount(n0 + 1);
  const start = toMin(await page.getByTestId('slot-first-start').inputValue());
  const end1 = toMin(await page.getByTestId('slot-end-1').inputValue());
  const mid = start + Math.max(5, Math.floor((end1 - start) / 10) * 5);
  await page.getByTestId('slot-end-0').fill(toTxt(mid));
  await page.getByTestId('slot-end-0').press('Tab');
  await expect(rows.nth(1).locator('td').nth(1)).toHaveText(toTxt(mid));
  await page.getByTestId('slot-append').click();
  await expect(rows).toHaveCount(n0 + 2);
  await page.getByTestId('slot-remove-1').click();
  await expect(rows).toHaveCount(n0 + 1);
  await expect(rows.nth(0).locator('td').nth(3)).toHaveText(`${toTxt(start)}-${toTxt(end1)}`); // le précédent s'allonge
  await page.getByTestId('slots-save').click();
  await expect(page.getByText('Créneaux horaires enregistrés.')).toBeVisible();

  // postes : nouvelle couleur pour « Bureau », création et suppression
  await page.goto('./#/parametres/postes');
  const bureau = page.getByTestId('poste-row').filter({ has: page.locator('input[value="Bureau"]') });
  await bureau.getByTestId('poste-color').click();
  await bureau.getByRole('button', { name: 'Bureau : #FFC58F' }).click();
  await page.getByTestId('poste-new-name').fill('Infirmerie');
  await page.getByRole('button', { name: 'Couleur du nouveau poste : #C9B3F5' }).click();
  await page.getByTestId('poste-add').click();
  await page.getByTestId('poste-row').filter({ has: page.locator('input[value="Bus"]') }).getByTestId('poste-delete').click();
  await page.getByTestId('postes-save').click();
  await expect(page.getByText('Postes enregistrés.')).toBeVisible();
  await expect(page.getByTestId('poste-row').filter({ has: page.locator('input[value="Infirmerie"]') })).toHaveCount(1);
  await expect(page.locator('input[value="Bus"]')).toHaveCount(0);

  // la couleur s'applique dans les plannings ; la boîte à outils suit la liste
  await page.goto('./#/');
  await page.getByTestId('day-jeudi').click();
  await page.getByTestId('apply-constraints').click();
  const tt = page.getByTestId('timetable');
  await expect(tt.locator('.run-hl', { hasText: /^Bureau$/ }).first()).toHaveCSS('background-color', 'rgb(255, 197, 143)');
  await tt.locator('td.cell', { hasText: /^Aide bureau$/ }).first().click();
  const editor = page.getByTestId('cell-editor');
  await expect(editor.getByRole('button', { name: 'Infirmerie', exact: true })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Bus', exact: true })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Infirmerie', exact: true }).click();
  await expect(tt.locator('.run-hl', { hasText: /^Infirmerie$/ })).toHaveCSS('background-color', 'rgb(201, 179, 245)');
  await expect(page.locator('.legend')).toContainText('Infirmerie');

  // modèles : plus d'import Word ; « Nouveau » reprend les créneaux et le personnel du jour
  await page.goto('./#/parametres/modeles');
  await expect(page.getByTestId('open-import')).toHaveCount(0);
  await page.getByTestId('tpl-new-lundi').click();
  const ed = page.getByTestId('template-editor');
  await expect(ed.getByRole('heading', { name: 'Nouveau modèle — Lundi' })).toBeVisible();
  const ett = ed.getByTestId('timetable');
  await expect(ett.locator('td.time').first()).toHaveText(`${toTxt(start)}-${toTxt(end1)}`);
  await expect(ett.locator('thead th', { hasText: /^CAMILLE$/ })).toBeVisible();
  await expect(ett.locator('td.cell[data-cell]:not(.dark)')).toHaveCount(0); // tableau vide
  // remplir une case avec la boîte à outils, puis la glisser vers une autre personne
  const firstFree = ett.locator('td.cell:not([data-cell])').first();
  await firstFree.click();
  await ed.getByTestId('cell-editor').getByRole('button', { name: 'Permanence', exact: true }).click();
  await expect(ett.locator('td.cell', { hasText: /^Permanence$/ })).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(ett.locator('td.cell', { hasText: /^Permanence$/ })).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(ett.locator('td.cell', { hasText: /^Permanence$/ })).toHaveCount(1);
  await expect(ed.getByTestId('template-save')).toHaveText('Écraser et enregistrer sur le modèle actuel');
  await ed.getByTestId('template-save').click(); // confirmation acceptée
  await expect(page.getByText('Modèle du lundi enregistré.')).toBeVisible();
  await expect(ed).toHaveCount(0);
  await expect(page.getByTestId('tpl-lundi')).toContainText('Créé dans l’application');

  // supprimer le modèle, puis le restaurer depuis « Versions »
  await page.getByTestId('tpl-delete-lundi').click();
  await expect(page.getByText('Modèle du lundi supprimé.')).toBeVisible();
  await expect(page.getByTestId('tpl-lundi')).toContainText('Aucun modèle');
  await page.goto('./#/');
  await expect(page.getByTestId('day-lundi')).toBeDisabled();
  await expect(page.getByText(/Modèle manquant pour : Lundi\./)).toBeVisible();
  await page.goto('./#/parametres/modeles');
  await page.getByTestId('tpl-lundi').getByRole('button', { name: 'Versions' }).click();
  await page.getByRole('button', { name: 'Restaurer' }).first().click();
  await expect(page.getByText('Modèle du lundi enregistré.').last()).toBeVisible();
  await expect(page.getByTestId('tpl-lundi')).not.toContainText('Aucun modèle');
  expect(errors).toEqual([]);
});

test('historique : les personnes absentes toute la journée ne sont pas affichées', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-jeudi').click();
  await page.getByTestId('absent-morgan').check();
  await page.getByTestId('apply-constraints').click();
  await page.getByTestId('save').click();
  await page.getByTestId('confirm-save').click();
  await page.getByRole('link', { name: 'Historique' }).click();
  await page.getByTestId('history-item').first().locator('button').first().click();
  const tt = page.getByTestId('timetable');
  await expect(tt.locator('thead th', { hasText: /^CAMILLE$/ })).toBeVisible();
  await expect(tt.locator('thead th', { hasText: /^MORGAN$/ })).toHaveCount(0);
  await expect(page.getByTestId('history-constraints')).toContainText('Morgan absent(e) toute la journée');
  expect(errors).toEqual([]);
});

test('outils du jour : horaires surlignés, boîte à outils, À pourvoir, absents, impression, réinitialiser, nouveau, suppression', async ({ page }) => {
  const errors = watchErrors(page);
  await login(page);
  await page.getByTestId('day-jeudi').click();
  await page.getByTestId('absent-morgan').check();
  await page.getByTestId('apply-constraints').click();
  const tt = page.getByTestId('timetable');
  const wrap = page.locator('.tt-wrap');

  // toutes les colonnes tiennent dans la page
  const fits = () => wrap.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  expect(await fits()).toBe(true);

  // sélection d'un poste : son horaire est surligné à gauche
  await expect(tt.locator('td.time-sel')).toHaveCount(0);
  await tt.locator('td.uncovered', { hasText: /^Bureau$/ }).click();
  expect(await tt.locator('td.time-sel').count()).toBeGreaterThan(0);
  await expect(tt.locator('td.time-sel').first()).toContainText('7h40');

  // boîte à outils : poste appliqué immédiatement, plus de « Intervertir avec »
  const editor = page.getByTestId('cell-editor');
  await expect(editor.getByText('Intervertir avec')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Permanence', exact: true }).click();
  await expect(tt.locator('td.selected')).toHaveText(/^Permanence/);
  // plus de bouton « OK » ni de case « à valider »
  await expect(tt.locator('.cell-tools')).toHaveCount(0);
  await expect(tt.locator('td.pending')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^OK/ })).toHaveCount(0);
  await expect(tt.locator('td.uncovered', { hasText: /^Bureau$/ })).toHaveCount(0);
  // repliable par le bouton rond
  await page.getByTestId('toggle-toolbox').click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByTestId('toggle-toolbox')).toHaveText('+');
  await page.getByTestId('toggle-toolbox').click();
  await expect(page.getByTestId('cell-editor')).toBeVisible();
  await page.keyboard.press('Escape');

  // colonne « À pourvoir » : ajoutée, alimentée par glisser-déposer, toujours dans la largeur de la page
  await page.getByTestId('toggle-apourvoir').click();
  await expect(tt.locator('thead th', { hasText: 'À POURVOIR' })).toBeVisible();
  expect(await fits()).toBe(true);
  await dragTo(page, await point(page, /^MORGAN/, '7h40'), await point(page, /^À POURVOIR$/, '7h40'));
  const apv = tt.locator('td.col-apourvoir', { hasText: 'Permanence' });
  await expect(apv).toHaveCount(1);
  await expect(apv).not.toHaveClass(/deficit|uncovered/); // comme pour une personne : pas en rouge
  await expect(tt.locator('thead th.col-apourvoir')).toHaveCSS('color', 'rgb(255, 90, 90)'); // titre en rouge
  await page.getByTestId('toggle-apourvoir').click(); // confirmation acceptée
  await expect(tt.locator('thead th', { hasText: 'À POURVOIR' })).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(tt.locator('thead th', { hasText: 'À POURVOIR' })).toBeVisible();

  // bouton « − » dans l'en-tête de l'absent : la colonne est masquée, son initiale apparaît au-dessus du tableau
  await expect(tt.locator('thead th.col-absent')).toHaveCount(1);
  await page.getByTestId('hide-column').click();
  await expect(tt.locator('thead th.col-absent')).toHaveCount(0);
  await expect(page.getByTestId('show-column')).toHaveText('M');
  await expect(page.getByTestId('show-column')).toHaveAttribute('title', 'Afficher la colonne de MORGAN');
  expect(await fits()).toBe(true);
  await page.getByTestId('show-column').click();
  await expect(tt.locator('thead th.col-absent')).toHaveCount(1);
  await expect(page.getByTestId('hidden-columns')).toHaveCount(0);

  // masquer / afficher tous les absents
  await expect(tt.locator('thead th.col-absent')).toHaveCount(1);
  await page.getByTestId('hide-absents').click();
  await expect(tt.locator('thead th.col-absent')).toHaveCount(0);
  await expect(page.getByTestId('hide-absents')).toHaveText('Afficher les absents');
  await expect(page.getByTestId('show-column')).toHaveCount(1);
  await page.getByTestId('hide-absents').click();
  await expect(tt.locator('thead th.col-absent')).toHaveCount(1);

  // impression : absents masqués, ajusté à une page
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(tt.locator('thead th.col-absent')).toHaveCount(0);
  const scale = Number(await wrap.getAttribute('data-print-scale'));
  expect(scale).toBeGreaterThan(0.2);
  expect(scale).toBeLessThanOrEqual(1);
  expect(await wrap.getAttribute('data-print-page')).toMatch(/^A4 (portrait|landscape)$/);
  expect(await page.locator('#print-page-style').textContent()).toContain('@page');
  // la colonne « À pourvoir » est imprimée, texte noir lisible, titre rouge
  await page.emulateMedia({ media: 'print' });
  await expect(apv).toBeVisible();
  await expect(apv).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(tt.locator('thead th.col-apourvoir')).toHaveCSS('color', 'rgb(208, 0, 0)');
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(tt.locator('thead th.col-absent')).toHaveCount(1);
  await expect(page.locator('#print-page-style')).toHaveCount(0);

  // aperçu avant impression : feuille A4 en grand, absents masqués, « À pourvoir » présent
  await page.getByTestId('open-preview').click();
  const pv = page.getByTestId('print-preview');
  await expect(pv).toBeVisible();
  await expect(page.getByTestId('preview-info')).toHaveText(/^A4 (portrait|paysage) · échelle \d+ %$/);
  await expect(pv.locator('thead th.col-absent')).toHaveCount(0);
  await expect(pv.locator('thead th', { hasText: 'À POURVOIR' })).toBeVisible();
  await expect(pv.locator('td', { hasText: /^Permanence$/ }).first()).toBeVisible();
  const sheet = (await pv.locator('.preview-sheet').boundingBox())!;
  expect(sheet.height).toBeGreaterThan(600); // en grand
  await page.keyboard.press('Delete'); // sans effet sous l'aperçu
  await page.getByTestId('preview-close').click();
  await expect(pv).toHaveCount(0);
  await expect(tt.locator('thead th', { hasText: 'À POURVOIR' })).toBeVisible();

  // réinitialiser : retour au planning de base, absences effacées
  await page.getByTestId('reset').click();
  await expect(tt.locator('thead th', { hasText: 'À POURVOIR' })).toHaveCount(0);
  await expect(page.getByTestId('uncovered-count')).toHaveCount(0);
  await expect(page.getByTestId('constraints-summary')).toHaveCount(0);
  await expect(tt.locator('td.moved')).toHaveCount(0);
  await expect(tt.locator('thead th.col-absent')).toHaveCount(0);

  // sauvegarde : écrase la précédente (un seul planning par jour)
  for (const label of ['premier', 'second']) {
    await page.getByTestId('save').click();
    await page.getByTestId('save-dialog').locator('input').fill(label);
    await page.getByTestId('confirm-save').click();
    await expect(page.getByTestId('save-dialog')).toHaveCount(0);
  }
  await page.getByRole('link', { name: 'Historique' }).click();
  await expect(page.getByTestId('history-item')).toHaveCount(1);
  await expect(page.getByTestId('history-item')).toContainText('second');

  // « Nouveau » sous le jour : repart du planning de base
  await page.getByRole('link', { name: 'Accueil' }).first().click();
  await expect(page.getByTestId('new-jeudi')).toBeVisible();
  await page.getByTestId('new-jeudi').click();
  await expect(page.getByTestId('constraints-dialog')).toBeVisible();
  await expect(page.getByTestId('absent-morgan')).not.toBeChecked();
  await page.getByTestId('apply-constraints').click();
  await expect(page.getByTestId('uncovered-count')).toHaveCount(0);

  // historique : corbeille rouge
  await page.getByRole('link', { name: 'Historique' }).click();
  await page.getByTestId('delete-day').click();
  await expect(page.getByTestId('history-item')).toHaveCount(0);
  await expect(page.getByText('Aucune journée enregistrée.')).toBeVisible();
  expect(errors).toEqual([]);
});

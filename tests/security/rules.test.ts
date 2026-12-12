/**
 * Règles Firestore (émulateur) : seul l'UID autorisé lit et écrit ; tout autre
 * compte et l'accès anonyme sont refusés ; les versions de modèle sont immuables.
 * Exécution : npm run test:security (données fictives uniquement).
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, updateDoc, deleteDoc, terminate } from 'firebase/firestore';
import { FirestoreRepo, RULES_HINT } from '../../src/storage/firestoreRepo';
import { AUTHORIZED_UID } from '../../src/storage/config';
import { DEFAULT_RULES } from '../../src/domain/types';
import { demoPeople, demoTemplate } from '../../src/demo/demoData';

const PROJECT = 'demo-cripon-edt';
const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
let env: RulesTestEnvironment;
const apps: FirebaseApp[] = [];

function modularDb(uid: string | null, projectId = PROJECT) {
  const app = initializeApp({ projectId, apiKey: 'fake' }, `app-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, HOST, Number(PORT), uid ? { mockUserToken: { user_id: uid, sub: uid } } : undefined);
  return db;
}

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: HOST, port: Number(PORT) } });
});
beforeEach(async () => env.clearFirestore());
afterAll(async () => {
  for (const a of apps) {
    await terminate(getFirestore(a)).catch(() => {});
    await deleteApp(a).catch(() => {});
  }
  await env.cleanup();
});

describe('règles Firestore', () => {
  it("l'UID configuré dans l'application est celui des règles", () => {
    expect(readFileSync('firestore.rules', 'utf8')).toContain(`'${AUTHORIZED_UID}'`);
  });

  it("l'UID autorisé fait tout le parcours de l'application (dépôt réel)", async () => {
    const repo = new FirestoreRepo(modularDb(AUTHORIZED_UID));
    await repo.saveYear({ id: '2026-2027', label: '2026–2027', archived: false, createdAt: new Date().toISOString() });
    await repo.saveSettings({ activeYearId: '2026-2027', options: { showAPourvoir: true } });
    await repo.saveRules('2026-2027', DEFAULT_RULES);
    await repo.savePeople('2026-2027', demoPeople());
    const tpl = demoTemplate('jeudi');
    const tid = await repo.saveTemplate('2026-2027', tpl);
    expect((await repo.getTemplate('2026-2027', 'jeudi'))?.versionId).toBe(tid);
    const v = await repo.saveDayVersion('2026-2027', {
      schemaVersion: 1, date: '2026-12-03', yearId: '2026-2027', weekday: 'jeudi', templateVersionId: tid, people: demoPeople(), plan: tpl.plan,
      constraintsText: '', events: [], status: 'valide', deficits: [], exceptions: [], solverStatus: 'reference', profile: 'REF',
      createdAt: new Date().toISOString(), parentVersionId: null, label: 'Test',
    });
    const day = await repo.getDay('2026-2027', '2026-12-03');
    expect(day?.version.id).toBe(v.id);
    expect((await repo.listDayVersions('2026-2027', '2026-12-03')).length).toBe(1);
    // une nouvelle sauvegarde écrase la précédente
    await repo.saveDayVersion('2026-2027', { ...v, label: 'Modifié', createdAt: new Date().toISOString() });
    const again = await repo.listDayVersions('2026-2027', '2026-12-03');
    expect(again.map((x) => x.label)).toEqual(['Modifié']);
    // suppression (corbeille de l'historique)
    await repo.deleteDay('2026-2027', '2026-12-03');
    expect(await repo.getDay('2026-2027', '2026-12-03')).toBeNull();
    expect(await repo.listDays('2026-2027')).toEqual([]);
    expect((await repo.listPeople('2026-2027')).length).toBe(demoPeople().length);
    await repo.deletePerson('2026-2027', demoPeople()[0].id);
  });

  it('un autre compte est refusé en lecture et en écriture', async () => {
    await setDoc(doc(modularDb(AUTHORIZED_UID), 'years/2026-2027'), { id: '2026-2027', label: 'x', archived: false });
    const other = modularDb('un-autre-compte');
    await assertFails(getDoc(doc(other, 'years/2026-2027')));
    await assertFails(setDoc(doc(other, 'years/2027-2028'), { id: '2027-2028', label: 'x', archived: false }));
    await assertFails(getDoc(doc(other, 'settings/main')));
    const repo = new FirestoreRepo(other);
    await expect(repo.listYears()).rejects.toThrow();
  });

  it("l'accès anonyme est refusé", async () => {
    const anon = modularDb(null);
    await assertFails(getDoc(doc(anon, 'settings/main')));
    await assertFails(setDoc(doc(anon, 'settings/main'), { activeYearId: '2026-2027' }));
    await expect(new FirestoreRepo(anon).listYears()).rejects.toThrow(/Accès refusé/);
  });

  it('les versions de modèle sont immuables ; un autre compte ne peut supprimer aucune journée', async () => {
    const db = modularDb(AUTHORIZED_UID);
    const repo = new FirestoreRepo(db);
    await repo.saveYear({ id: '2026-2027', label: '2026–2027', archived: false, createdAt: new Date().toISOString() });
    const tid = await repo.saveTemplate('2026-2027', demoTemplate('lundi'));
    const vref = doc(db, `years/2026-2027/templates/lundi/versions/${tid}`);
    await assertSucceeds(getDoc(vref));
    await assertFails(updateDoc(vref, { createdAt: 'x' }));
    await assertFails(deleteDoc(vref));
    await assertFails(deleteDoc(doc(db, 'years/2026-2027')));
    await setDoc(doc(db, 'years/2026-2027/days/2026-12-03'), { date: '2026-12-03', currentVersionId: 'actuel', status: 'valide' });
    await assertFails(deleteDoc(doc(modularDb('un-autre-compte'), 'years/2026-2027/days/2026-12-03')));
    await assertSucceeds(deleteDoc(doc(db, 'years/2026-2027/days/2026-12-03')));
  });

  it('créneaux, postes et suppression du modèle du jour : propriétaire seul', async () => {
    const db = modularDb(AUTHORIZED_UID);
    const repo = new FirestoreRepo(db);
    await repo.saveYear({ id: '2026-2027', label: '2026–2027', archived: false, createdAt: new Date().toISOString() });
    const slots = { lundi: [{ start: 450, end: 480 }, { start: 480, end: 510 }] };
    await repo.saveConfig('2026-2027', 'creneaux', { days: slots });
    await repo.saveConfig('2026-2027', 'postes', { list: [{ id: 'bureau', label: 'Bureau', color: '#FFC58F' }] });
    expect(await repo.getConfig<{ days: unknown }>('2026-2027', 'creneaux')).toEqual({ days: slots });
    expect((await repo.getConfig<{ list: unknown[] }>('2026-2027', 'postes'))?.list).toHaveLength(1);
    await assertFails(setDoc(doc(db, 'years/2026-2027/config/autre'), { x: 1 }));
    const other = modularDb('un-autre-compte');
    await assertFails(getDoc(doc(other, 'years/2026-2027/config/postes')));
    await assertFails(setDoc(doc(other, 'years/2026-2027/config/postes'), { list: [] }));

    const tid = await repo.saveTemplate('2026-2027', demoTemplate('mardi'));
    await assertFails(deleteDoc(doc(other, 'years/2026-2027/templates/mardi')));
    await repo.deleteTemplate('2026-2027', 'mardi');
    expect(await repo.getTemplate('2026-2027', 'mardi')).toBeNull();
    await assertFails(deleteDoc(doc(db, `years/2026-2027/templates/mardi/versions/${tid}`)));
  });

  it('les écritures mal formées sont refusées même pour le propriétaire', async () => {
    const db = modularDb(AUTHORIZED_UID);
    await assertFails(setDoc(doc(db, 'years/annee'), { id: 'annee', label: 'x', archived: false }));
    await assertFails(setDoc(doc(db, 'settings/main'), { activeYearId: 'pas-une-annee' }));
    await assertFails(setDoc(doc(db, 'years/2026-2027/days/demain'), { date: 'demain', currentVersionId: 'v', status: 'valide' }));
    await assertFails(setDoc(doc(db, 'autre/collection'), { a: 1 }));
    await assertSucceeds(setDoc(doc(db, 'years/2026-2027'), { id: '2026-2027', label: 'x', archived: false }));
  });
});

// Règles encore publiées dans la console avant la mise à jour (enregistrements en création seule) :
// la sauvegarde répétée doit continuer de fonctionner, la suppression doit expliquer quoi faire.
describe('règles anciennes encore publiées', () => {
  const LEGACY = 'demo-cripon-legacy';
  let legacy: RulesTestEnvironment;
  beforeAll(async () => {
    legacy = await initializeTestEnvironment({ projectId: LEGACY, firestore: { rules: readFileSync('tests/security/legacy.firestore.rules', 'utf8'), host: HOST, port: Number(PORT) } });
  });
  afterAll(async () => legacy.cleanup());

  it('les sauvegardes successives aboutissent ; la suppression indique de publier les règles', async () => {
    const repo = new FirestoreRepo(modularDb(AUTHORIZED_UID, LEGACY));
    const tpl = demoTemplate('jeudi');
    const base = {
      schemaVersion: 1, date: '2026-12-10', yearId: '2026-2027', weekday: 'jeudi' as const, templateVersionId: null, people: demoPeople(), plan: tpl.plan,
      constraintsText: '', events: [], status: 'valide' as const, deficits: [], exceptions: [], solverStatus: 'reference' as const, profile: 'REF' as const,
      createdAt: new Date().toISOString(), parentVersionId: null, label: 'Premier',
    };
    await repo.saveDayVersion('2026-2027', base);
    await repo.saveDayVersion('2026-2027', { ...base, label: 'Deuxième' });
    const v3 = await repo.saveDayVersion('2026-2027', { ...base, label: 'Troisième' });
    const day = await repo.getDay('2026-2027', '2026-12-10');
    expect(day?.version.label).toBe('Troisième');
    expect(day?.version.id).toBe(v3.id);
    expect((await repo.listDays('2026-2027')).map((d) => d.label)).toEqual(['Troisième']);
    await expect(repo.deleteDay('2026-2027', '2026-12-10')).rejects.toThrow(RULES_HINT);
    await repo.saveTemplate('2026-2027', tpl);
    await expect(repo.deleteTemplate('2026-2027', 'jeudi')).rejects.toThrow(RULES_HINT);
    await expect(repo.saveConfig('2026-2027', 'postes', { list: [] })).rejects.toThrow(RULES_HINT);
  });
});

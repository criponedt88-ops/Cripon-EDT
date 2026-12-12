/** Dépôt Firestore : chemins de la section 13, version + pointeur en un seul batch. */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  deleteDoc,
  writeBatch,
  limit,
  type Firestore,
} from 'firebase/firestore';
import type { Weekday } from '../domain/time';
import { SCHEMA_VERSION, type DayTemplate, type DayVersion, type Person, type RuleSettings } from '../domain/types';
import { clean, type AppSettings, type ConfigId, type DaySummary, type Repository, type TemplateRecord, type YearInfo } from './repository';

/** Message affiché quand les règles publiées dans la console sont antérieures à firestore.rules. */
export const RULES_HINT =
  'Les règles Firestore publiées ne sont pas à jour : dans la console Firebase, ouvrir Firestore Database → Règles, remplacer tout le contenu par celui du fichier firestore.rules du dépôt, puis cliquer sur Publier.';

function friendly(e: unknown): Error {
  const code = (e as { code?: string }).code ?? '';
  if (code.includes('permission-denied')) return new Error('Accès refusé par Firestore : compte non autorisé, ou règles Firestore publiées pas à jour (console Firebase → Firestore Database → Règles : coller le contenu du fichier firestore.rules du dépôt, puis Publier).');
  if (code.includes('unavailable') || code.includes('deadline')) return new Error('Réseau indisponible : la sauvegarde n’a pas abouti. Réessayer.');
  if (code.includes('resource-exhausted')) return new Error('Quota Firestore atteint.');
  return e instanceof Error ? e : new Error(String(e));
}

const isDenied = (e: unknown) => ((e as { code?: string }).code ?? '').includes('permission-denied');
async function guard<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    throw friendly(e);
  }
}

/** Identifiant unique de l'enregistrement d'une journée (écrasé à chaque sauvegarde). */
const CURRENT = 'actuel';

export class FirestoreRepo implements Repository {
  readonly kind = 'firestore' as const;
  constructor(private db: Firestore) {}

  getSettings() {
    return guard(async () => {
      const s = await getDoc(doc(this.db, 'settings', 'main'));
      return s.exists() ? (s.data() as AppSettings) : null;
    });
  }
  saveSettings(s: AppSettings) {
    return guard(() => setDoc(doc(this.db, 'settings', 'main'), clean(s)));
  }
  listYears() {
    return guard(async () => (await getDocs(collection(this.db, 'years'))).docs.map((d) => d.data() as YearInfo).sort((a, b) => (a.id < b.id ? 1 : -1)));
  }
  saveYear(y: YearInfo) {
    return guard(() => setDoc(doc(this.db, 'years', y.id), clean(y)));
  }
  listPeople(yearId: string) {
    return guard(async () => (await getDocs(collection(this.db, 'years', yearId, 'people'))).docs.map((d) => d.data() as Person));
  }
  savePeople(yearId: string, people: Person[]) {
    return guard(async () => {
      const b = writeBatch(this.db);
      for (const p of people) b.set(doc(this.db, 'years', yearId, 'people', p.id), clean(p));
      await b.commit();
    });
  }
  deletePerson(yearId: string, personId: string) {
    return guard(() => deleteDoc(doc(this.db, 'years', yearId, 'people', personId)));
  }
  getTemplate(yearId: string, weekday: Weekday) {
    return guard(async () => {
      const ptr = await getDoc(doc(this.db, 'years', yearId, 'templates', weekday));
      if (!ptr.exists()) return null;
      const id = (ptr.data() as { currentVersionId: string }).currentVersionId;
      const v = await getDoc(doc(this.db, 'years', yearId, 'templates', weekday, 'versions', id));
      return v.exists() ? ({ versionId: id, ...(v.data() as Omit<TemplateRecord, 'versionId'>) } as TemplateRecord) : null;
    });
  }
  listTemplateVersions(yearId: string, weekday: Weekday) {
    return guard(async () => {
      const q = query(collection(this.db, 'years', yearId, 'templates', weekday, 'versions'), orderBy('createdAt', 'desc'), limit(50));
      return (await getDocs(q)).docs.map((d) => ({ versionId: d.id, ...(d.data() as Omit<TemplateRecord, 'versionId'>) }) as TemplateRecord);
    });
  }
  saveTemplate(yearId: string, template: DayTemplate) {
    return guard(async () => {
      const ref = doc(collection(this.db, 'years', yearId, 'templates', template.weekday, 'versions'));
      const createdAt = new Date().toISOString();
      const b = writeBatch(this.db);
      b.set(ref, clean({ template, createdAt, schemaVersion: SCHEMA_VERSION }));
      b.set(doc(this.db, 'years', yearId, 'templates', template.weekday), { currentVersionId: ref.id, updatedAt: createdAt });
      await b.commit();
      return ref.id;
    });
  }
  getRules(yearId: string) {
    return guard(async () => {
      const s = await getDoc(doc(this.db, 'years', yearId, 'rules', 'arbitrages'));
      return s.exists() ? (s.data() as RuleSettings) : null;
    });
  }
  saveRules(yearId: string, rules: RuleSettings) {
    return guard(() => setDoc(doc(this.db, 'years', yearId, 'rules', 'arbitrages'), clean(rules)));
  }
  listDays(yearId: string) {
    return guard(async () => (await getDocs(collection(this.db, 'years', yearId, 'days'))).docs.map((d) => d.data() as DaySummary).sort((a, b) => (a.date < b.date ? 1 : -1)));
  }
  getDay(yearId: string, date: string) {
    return guard(async () => {
      const s = await getDoc(doc(this.db, 'years', yearId, 'days', date));
      if (!s.exists()) return null;
      const summary = s.data() as DaySummary;
      const v = await getDoc(doc(this.db, 'years', yearId, 'days', date, 'versions', summary.currentVersionId));
      return v.exists() ? { summary, version: { ...(v.data() as DayVersion), id: v.id } } : null;
    });
  }
  listDayVersions(yearId: string, date: string) {
    return guard(async () => {
      const q = query(collection(this.db, 'years', yearId, 'days', date, 'versions'), orderBy('createdAt', 'desc'), limit(100));
      return (await getDocs(q)).docs.map((d) => ({ ...(d.data() as DayVersion), id: d.id }));
    });
  }
  getDayVersion(yearId: string, date: string, versionId: string) {
    return guard(async () => {
      const v = await getDoc(doc(this.db, 'years', yearId, 'days', date, 'versions', versionId));
      return v.exists() ? { ...(v.data() as DayVersion), id: v.id } : null;
    });
  }
  saveDayVersion(yearId: string, version: Omit<DayVersion, 'id'>) {
    return guard(async () => {
      // un seul enregistrement par journée : le précédent est écrasé
      const ref = doc(this.db, 'years', yearId, 'days', version.date, 'versions', CURRENT);
      const v = { ...clean(version), id: CURRENT, parentVersionId: null } as DayVersion;
      const size = new Blob([JSON.stringify(v)]).size;
      if (size > 900_000) throw new Error(`Planning trop volumineux (${Math.round(size / 1024)} Kio).`);
      const summary: DaySummary = { date: v.date, weekday: v.weekday, currentVersionId: CURRENT, status: v.status, updatedAt: v.createdAt, label: v.label };
      const dayRef = doc(this.db, 'years', yearId, 'days', version.date);
      const old = await getDocs(collection(this.db, 'years', yearId, 'days', version.date, 'versions'));
      const b = writeBatch(this.db);
      for (const d of old.docs) if (d.id !== CURRENT) b.delete(d.ref);
      b.set(ref, v);
      b.set(dayRef, summary);
      try {
        await b.commit();
        return v;
      } catch (e) {
        if (!isDenied(e)) throw e;
      }
      // Règles publiées anciennes (enregistrements en création seule) : nouvel enregistrement,
      // la journée pointe vers le plus récent ; les anciens seront effacés dès que les règles seront à jour.
      const fresh = doc(collection(this.db, 'years', yearId, 'days', version.date, 'versions'));
      const v2 = { ...v, id: fresh.id } as DayVersion;
      const b2 = writeBatch(this.db);
      b2.set(fresh, v2);
      b2.set(dayRef, { ...summary, currentVersionId: fresh.id });
      await b2.commit();
      return v2;
    });
  }
  deleteTemplate(yearId: string, weekday: Weekday) {
    return guard(async () => {
      try {
        await deleteDoc(doc(this.db, 'years', yearId, 'templates', weekday));
      } catch (e) {
        if (isDenied(e)) throw new Error(`Suppression refusée par Firestore. ${RULES_HINT}`, { cause: e });
        throw e;
      }
    });
  }
  getConfig<T>(yearId: string, id: ConfigId) {
    return guard(async () => {
      const s = await getDoc(doc(this.db, 'years', yearId, 'config', id));
      return s.exists() ? (s.data() as T) : null;
    });
  }
  saveConfig(yearId: string, id: ConfigId, data: object) {
    return guard(async () => {
      try {
        await setDoc(doc(this.db, 'years', yearId, 'config', id), clean(data));
      } catch (e) {
        if (isDenied(e)) throw new Error(`Enregistrement refusé par Firestore. ${RULES_HINT}`, { cause: e });
        throw e;
      }
    });
  }
  deleteDay(yearId: string, date: string) {
    return guard(async () => {
      const old = await getDocs(collection(this.db, 'years', yearId, 'days', date, 'versions'));
      const b = writeBatch(this.db);
      for (const d of old.docs) b.delete(d.ref);
      b.delete(doc(this.db, 'years', yearId, 'days', date));
      try {
        await b.commit();
      } catch (e) {
        if (isDenied(e)) throw new Error(`Suppression refusée par Firestore. ${RULES_HINT}`, { cause: e });
        throw e;
      }
    });
  }
}

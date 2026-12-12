import type { Weekday } from '../domain/time';
import type { DayTemplate, DayVersion, Person, RuleSettings } from '../domain/types';

export interface AppSettings {
  activeYearId: string;
  options: {
    showAPourvoir: boolean;
  };
}

export interface YearInfo {
  id: string;
  label: string;
  archived: boolean;
  createdAt: string;
}

export interface TemplateRecord {
  versionId: string;
  template: DayTemplate;
  createdAt: string;
}

export interface DaySummary {
  date: string;
  weekday: Weekday;
  currentVersionId: string;
  status: DayVersion['status'];
  updatedAt: string;
  label: string;
}

export interface Backup {
  format: 'cripon-edt-backup';
  schemaVersion: number;
  exportedAt: string;
  yearId: string;
  year: YearInfo;
  people: Person[];
  rules: RuleSettings;
  templates: TemplateRecord[];
  days: { summary: DaySummary; versions: DayVersion[] }[];
}

export type ConfigId = 'creneaux' | 'postes';

export interface Repository {
  readonly kind: 'firestore' | 'memory';
  getSettings(): Promise<AppSettings | null>;
  saveSettings(s: AppSettings): Promise<void>;
  listYears(): Promise<YearInfo[]>;
  saveYear(y: YearInfo): Promise<void>;
  listPeople(yearId: string): Promise<Person[]>;
  savePeople(yearId: string, people: Person[]): Promise<void>;
  deletePerson(yearId: string, personId: string): Promise<void>;
  getTemplate(yearId: string, weekday: Weekday): Promise<TemplateRecord | null>;
  listTemplateVersions(yearId: string, weekday: Weekday): Promise<TemplateRecord[]>;
  saveTemplate(yearId: string, template: DayTemplate): Promise<string>;
  /** Supprime le modèle du jour (ses versions restent restaurables). */
  deleteTemplate(yearId: string, weekday: Weekday): Promise<void>;
  /** Paramètres de l'établissement : créneaux horaires et postes. */
  getConfig<T>(yearId: string, id: ConfigId): Promise<T | null>;
  saveConfig(yearId: string, id: ConfigId, data: object): Promise<void>;
  getRules(yearId: string): Promise<RuleSettings | null>;
  saveRules(yearId: string, rules: RuleSettings): Promise<void>;
  listDays(yearId: string): Promise<DaySummary[]>;
  getDay(yearId: string, date: string): Promise<{ summary: DaySummary; version: DayVersion } | null>;
  listDayVersions(yearId: string, date: string): Promise<DayVersion[]>;
  getDayVersion(yearId: string, date: string, versionId: string): Promise<DayVersion | null>;
  /** Enregistre la version ET le pointeur ensemble (batch) */
  /** Enregistre le planning du jour en écrasant l'enregistrement précédent (un seul par journée). */
  saveDayVersion(yearId: string, version: Omit<DayVersion, 'id'>): Promise<DayVersion>;
  /** Supprime le planning enregistré d'une journée. */
  deleteDay(yearId: string, date: string): Promise<void>;
}

/** Retire les undefined (refusés par Firestore) et clone. */
export function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

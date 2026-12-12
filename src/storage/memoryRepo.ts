/** Dépôt en mémoire : démonstration fictive et tests. Rien n'est écrit sur le disque. */
import type { Weekday } from '../domain/time';
import { uid } from '../domain/text';
import type { DayTemplate, DayVersion, Person, RuleSettings } from '../domain/types';
import { clean, type AppSettings, type ConfigId, type DaySummary, type Repository, type TemplateRecord, type YearInfo } from './repository';

export class MemoryRepo implements Repository {
  readonly kind = 'memory' as const;
  private settings: AppSettings | null = null;
  private years = new Map<string, YearInfo>();
  private people = new Map<string, Map<string, Person>>();
  private templates = new Map<string, TemplateRecord[]>();
  private rules = new Map<string, RuleSettings>();
  private days = new Map<string, DaySummary>();
  private versions = new Map<string, DayVersion[]>();
  private deletedTemplates = new Set<string>();
  private config = new Map<string, object>();
  /** Simulation d'erreur réseau (tests) */
  failNext = false;

  private check() {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Erreur réseau simulée');
    }
  }

  async getSettings() {
    return this.settings ? clean(this.settings) : null;
  }
  async saveSettings(s: AppSettings) {
    this.check();
    this.settings = clean(s);
  }
  async listYears() {
    return [...this.years.values()].map(clean).sort((a, b) => (a.id < b.id ? 1 : -1));
  }
  async saveYear(y: YearInfo) {
    this.check();
    this.years.set(y.id, clean(y));
  }
  async listPeople(yearId: string) {
    return [...(this.people.get(yearId)?.values() ?? [])].map(clean);
  }
  async savePeople(yearId: string, people: Person[]) {
    this.check();
    const m = this.people.get(yearId) ?? new Map();
    for (const p of people) m.set(p.id, clean(p));
    this.people.set(yearId, m);
  }
  async deletePerson(yearId: string, personId: string) {
    this.people.get(yearId)?.delete(personId);
  }
  async getTemplate(yearId: string, weekday: Weekday) {
    if (this.deletedTemplates.has(`${yearId}/${weekday}`)) return null;
    const list = this.templates.get(`${yearId}/${weekday}`) ?? [];
    return list.length ? clean(list[list.length - 1]) : null;
  }
  async listTemplateVersions(yearId: string, weekday: Weekday) {
    return [...(this.templates.get(`${yearId}/${weekday}`) ?? [])].reverse().map(clean);
  }
  async saveTemplate(yearId: string, template: DayTemplate) {
    this.check();
    const key = `${yearId}/${template.weekday}`;
    const list = this.templates.get(key) ?? [];
    const rec: TemplateRecord = { versionId: uid('tpl'), template: clean(template), createdAt: new Date().toISOString() };
    list.push(rec);
    this.templates.set(key, list);
    this.deletedTemplates.delete(key);
    return rec.versionId;
  }
  async deleteTemplate(yearId: string, weekday: Weekday) {
    this.check();
    this.deletedTemplates.add(`${yearId}/${weekday}`);
  }
  async getConfig<T>(yearId: string, id: ConfigId) {
    const v = this.config.get(`${yearId}/${id}`);
    return v ? (clean(v) as T) : null;
  }
  async saveConfig(yearId: string, id: ConfigId, data: object) {
    this.check();
    this.config.set(`${yearId}/${id}`, clean(data));
  }
  async getRules(yearId: string) {
    const r = this.rules.get(yearId);
    return r ? clean(r) : null;
  }
  async saveRules(yearId: string, rules: RuleSettings) {
    this.check();
    this.rules.set(yearId, clean(rules));
  }
  async listDays(yearId: string) {
    return [...this.days.entries()].filter(([k]) => k.startsWith(`${yearId}/`)).map(([, v]) => clean(v)).sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  async getDay(yearId: string, date: string) {
    const s = this.days.get(`${yearId}/${date}`);
    if (!s) return null;
    const v = (this.versions.get(`${yearId}/${date}`) ?? []).find((x) => x.id === s.currentVersionId);
    return v ? { summary: clean(s), version: clean(v) } : null;
  }
  async listDayVersions(yearId: string, date: string) {
    return [...(this.versions.get(`${yearId}/${date}`) ?? [])].reverse().map(clean);
  }
  async getDayVersion(yearId: string, date: string, versionId: string) {
    const v = (this.versions.get(`${yearId}/${date}`) ?? []).find((x) => x.id === versionId);
    return v ? clean(v) : null;
  }
  async saveDayVersion(yearId: string, version: Omit<DayVersion, 'id'>) {
    this.check();
    const v: DayVersion = { ...clean(version), id: 'actuel', parentVersionId: null } as DayVersion;
    const key = `${yearId}/${version.date}`;
    this.versions.set(key, [v]);
    this.days.set(key, { date: v.date, weekday: v.weekday, currentVersionId: v.id, status: v.status, updatedAt: v.createdAt, label: v.label });
    return clean(v);
  }
  async deleteDay(yearId: string, date: string) {
    this.check();
    this.versions.delete(`${yearId}/${date}`);
    this.days.delete(`${yearId}/${date}`);
  }
}

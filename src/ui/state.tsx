/** État applicatif partagé : dépôt, année active, personnes, modèles, règles, notifications. */
import { applyHouseRules } from '../domain/houseRules';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { WEEKDAYS, schoolYearOf, todayParis, type Weekday } from '../domain/time';
import { DEFAULT_RULES, type Person, type RuleSettings } from '../domain/types';
import type { AppSettings, Repository, TemplateRecord, YearInfo } from '../storage/repository';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

export interface AppState {
  repo: Repository;
  userLabel: string;
  demo: boolean;
  ready: boolean;
  settings: AppSettings | null;
  years: YearInfo[];
  yearId: string;
  people: Person[];
  rules: RuleSettings;
  templates: Partial<Record<Weekday, TemplateRecord | null>>;
  reload: () => Promise<void>;
  setYear: (id: string) => Promise<void>;
  notify: (text: string, kind?: Toast['kind']) => void;
  toasts: Toast[];
  logout: () => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppState manquant');
  return v;
}

let toastSeq = 0;

export function AppProvider(props: { repo: Repository; userLabel: string; demo: boolean; onLogout: () => void; children: ReactNode }) {
  const { repo } = props;
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [years, setYears] = useState<YearInfo[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [rules, setRules] = useState<RuleSettings>(DEFAULT_RULES);
  const [templates, setTemplates] = useState<Partial<Record<Weekday, TemplateRecord | null>>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = ++toastSeq;
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 15000 : 4500);
  }, []);

  const loadYear = useCallback(
    async (yearId: string) => {
      const [pp, rr, ...tt] = await Promise.all([repo.listPeople(yearId), repo.getRules(yearId), ...WEEKDAYS.map((wd) => repo.getTemplate(yearId, wd))]);
      setPeople(pp.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'cpe' ? 1 : -1)));
      setRules({ ...DEFAULT_RULES, ...(rr ?? {}) });
      const t: Partial<Record<Weekday, TemplateRecord | null>> = {};
      // les modèles déjà enregistrés suivent les consignes actuelles (« Tours des cours »…)
      WEEKDAYS.forEach((wd, i) => {
        const r = tt[i];
        t[wd] = r ? { ...r, template: { ...r.template, plan: applyHouseRules(r.template.plan).plan } } : r;
      });
      setTemplates(t);
    },
    [repo],
  );

  const reload = useCallback(async () => {
    try {
      let s = await repo.getSettings();
      if (!s) {
        const yid = schoolYearOf(todayParis());
        s = { activeYearId: yid, options: { showAPourvoir: true } };
        await repo.saveYear({ id: yid, label: yid.replace('-', '–'), archived: false, createdAt: new Date().toISOString() });
        await repo.saveRules(yid, DEFAULT_RULES);
        await repo.saveSettings(s);
      }
      setSettings(s);
      setYears(await repo.listYears());
      await loadYear(s.activeYearId);
      setReady(true);
    } catch (e) {
      notify((e as Error).message, 'error');
      setReady(true);
    }
  }, [repo, loadYear, notify]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setYear = useCallback(
    async (id: string) => {
      const s = { ...(settings ?? { options: { showAPourvoir: true } }), activeYearId: id } as AppSettings;
      await repo.saveSettings(s);
      setSettings(s);
      await loadYear(id);
    },
    [repo, settings, loadYear],
  );

  const value = useMemo<AppState>(
    () => ({
      repo,
      userLabel: props.userLabel,
      demo: props.demo,
      ready,
      settings,
      years,
      yearId: settings?.activeYearId ?? '',
      people,
      rules,
      templates,
      reload,
      setYear,
      notify,
      toasts,
      logout: props.onLogout,
    }),
    [repo, props.userLabel, props.demo, ready, settings, years, people, rules, templates, reload, setYear, notify, toasts, props.onLogout],
  );
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

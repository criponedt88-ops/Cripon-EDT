/** Paramètres : année scolaire, personnes, modèles (import Word), règles et arbitrages, sauvegarde, diagnostic. */
import { useEffect, useState } from 'react';
import * as E from '../../domain/edit';
import { ROLES, ROLE_CODES, type RoleCode } from '../../domain/roles';
import { slug } from '../../domain/text';
import { WEEKDAYS, WEEKDAY_LABEL, fmtRange, parseRange, type Weekday } from '../../domain/time';
import { DEFAULT_RULES, SCHEMA_VERSION, type DayHours, type DayTemplate, type Person } from '../../domain/types';
import type { Backup, TemplateRecord } from '../../storage/repository';
import { ImportWizard } from '../components/ImportWizard';
import { TemplateEditor } from '../components/TemplateEditor';
import { Timetable } from '../components/Timetable';
import { Dialog, TimeInput, download } from '../components/widgets';
import { useApp } from '../state';

const TABS: [string, string][] = [
  ['annee', 'Année scolaire'],
  ['personnes', 'Personnes'],
  ['modeles', 'Modèles'],
  ['sauvegarde', 'Sauvegarde'],
  ['diagnostic', 'Diagnostic'],
];

export function SettingsPage({ tab }: { tab: string }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h1>Paramètres</h1>
      <div className="tabs">
        {TABS.map(([id, label]) => (
          <a key={id} href={`#/parametres/${id}`} className={tab === id ? 'active' : ''}>
            {label}
          </a>
        ))}
      </div>
      {tab === 'annee' && <YearTab />}
      {tab === 'personnes' && <PeopleTab />}
      {tab === 'modeles' && <TemplatesTab />}
      {tab === 'sauvegarde' && <BackupTab />}
      {tab === 'diagnostic' && <DiagnosticTab />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function YearTab() {
  const app = useApp();
  const [label, setLabel] = useState('');
  const [copy, setCopy] = useState(true);
  const create = async () => {
    const m = /^(\d{4})\s*[-–/]\s*(\d{4})$/.exec(label.trim());
    if (!m || Number(m[2]) !== Number(m[1]) + 1) return app.notify('Format attendu : 2027-2028.', 'error');
    const id = `${m[1]}-${m[2]}`;
    if (app.years.some((y) => y.id === id)) return app.notify('Cette année existe déjà.', 'error');
    try {
      await app.repo.saveYear({ id, label: `${m[1]}–${m[2]}`, archived: false, createdAt: new Date().toISOString() });
      await app.repo.saveRules(id, copy ? app.rules : DEFAULT_RULES);
      if (copy) {
        await app.repo.savePeople(id, app.people);
        for (const wd of WEEKDAYS) {
          const t = app.templates[wd];
          if (t) await app.repo.saveTemplate(id, t.template);
        }
      }
      app.notify(`Année ${id} créée.`);
      setLabel('');
      await app.reload();
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };
  const toggleArchive = async (id: string) => {
    const y = app.years.find((x) => x.id === id);
    if (!y) return;
    await app.repo.saveYear({ ...y, archived: !y.archived });
    await app.reload();
  };
  return (
    <div className="panel col">
      <table className="simple">
        <thead>
          <tr>
            <th>Année</th>
            <th>État</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {app.years
            .slice()
            .sort((a, b) => b.id.localeCompare(a.id))
            .map((y) => (
              <tr key={y.id}>
                <td>{y.label}</td>
                <td>
                  {y.id === app.yearId ? <span className="badge ok">active</span> : null} {y.archived && <span className="badge">archivée</span>}
                </td>
                <td className="row">
                  {y.id !== app.yearId && (
                    <button className="small" onClick={() => app.setYear(y.id)}>
                      Activer
                    </button>
                  )}
                  <button className="small" onClick={() => toggleArchive(y.id)}>
                    {y.archived ? 'Désarchiver' : 'Archiver'}
                  </button>
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      <div className="row">
        <input placeholder="2027-2028" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Nouvelle année" />
        <label className="row" style={{ gap: 4 }}>
          <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> Reprendre personnes, modèles et règles de l’année active
        </label>
        <button className="primary" onClick={create}>
          Créer l’année
        </button>
      </div>
      <p className="muted">Les journées et l’historique restent rattachés à leur année. Une année archivée reste consultable.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------

function PeopleTab() {
  const app = useApp();
  const [list, setList] = useState<Person[]>(() => JSON.parse(JSON.stringify(app.people)));
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    setList(JSON.parse(JSON.stringify(app.people)));
    setDirty(false);
  }, [app.people]);

  const upd = (id: string, fn: (p: Person) => Person) => {
    setList((l) => l.map((p) => (p.id === id ? fn(p) : p)));
    setDirty(true);
  };
  const setHour = (p: Person, wd: Weekday, k: keyof DayHours, v: number | null) =>
    upd(p.id, (x) => {
      const cur = x.hours[wd];
      if (!cur && v === null) return x;
      const base: DayHours = cur ?? { start: 8 * 60, end: 17 * 60 };
      const next = { ...base, [k]: v } as DayHours;
      if (next.missionEnd == null) delete next.missionEnd;
      return { ...x, hours: { ...x.hours, [wd]: next } };
    });

  /** Nouvelle personne : fiche + horaires enregistrés tout de suite, colonne ajoutée aux plannings de base. */
  const add = async (v: NewPerson) => {
    const name = v.name.trim();
    let id = slug(name) || 'aed';
    const taken = new Set([...list, ...app.people].map((p) => p.id));
    while (taken.has(id)) id += '_';
    const hours: Person['hours'] = {};
    for (const wd of WEEKDAYS) hours[wd] = v.days[wd] ? { start: v.days[wd]!.start, end: v.days[wd]!.end } : null;
    const person: Person = { id, name, aliases: [], kind: 'aed', active: true, hours };
    try {
      await app.repo.savePeople(app.yearId, [...list, person]);
      const added: string[] = [];
      if (v.addColumns) {
        for (const wd of WEEKDAYS) {
          const t = app.templates[wd];
          const h = v.days[wd];
          if (!t || !h) continue;
          const plan = E.addPersonColumn(t.template.plan, person, h);
          if (plan === t.template.plan) continue;
          await app.repo.saveTemplate(app.yearId, { ...t.template, plan });
          added.push(WEEKDAY_LABEL[wd].toLowerCase());
        }
      }
      setAdding(false);
      await app.reload();
      app.notify(`${name} ajouté(e).${added.length ? ` Colonne ajoutée au planning de base : ${added.join(', ')}.` : ''}`);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };
  const remove = async (p: Person) => {
    if (!confirm(`Supprimer la fiche ${p.name} ? Les journées déjà enregistrées ne sont pas modifiées.`)) return;
    try {
      await app.repo.deletePerson(app.yearId, p.id);
      await app.reload();
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };
  const save = async () => {
    try {
      await app.repo.savePeople(app.yearId, list);
      await app.reload();
      app.notify('Personnes enregistrées.');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  return (
    <div className="panel col" data-testid="people-tab">
      <div className="issue info">Aucun motif d’absence n’est enregistré. Les horaires servent de disponibilités par défaut ; les écarts du jour se saisissent dans « Contraintes du jour ».</div>
      <div style={{ overflowX: 'auto' }}>
        <table className="simple">
          <thead>
            <tr>
              <th>Nom</th>
              <th>Rôle</th>
              <th>Actif</th>
              <th>Alias</th>
              <th>Interdits</th>
              {WEEKDAYS.map((wd) => (
                <th key={wd}>{WEEKDAY_LABEL[wd]}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <td>
                  <input value={p.name} onChange={(e) => upd(p.id, (x) => ({ ...x, name: e.target.value }))} style={{ width: 110 }} aria-label="Nom" />
                </td>
                <td>{p.kind === 'cpe' ? 'CPE' : 'AED'}</td>
                <td>
                  <input type="checkbox" checked={p.active} onChange={(e) => upd(p.id, (x) => ({ ...x, active: e.target.checked }))} aria-label="Actif" />
                </td>
                <td>
                  <input
                    value={p.aliases.join(', ')}
                    onChange={(e) => upd(p.id, (x) => ({ ...x, aliases: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) }))}
                    style={{ width: 110 }}
                    aria-label="Alias"
                  />
                </td>
                <td>
                  <select
                    multiple
                    value={p.restrictions?.noRoles ?? []}
                    onChange={(e) => upd(p.id, (x) => ({ ...x, restrictions: { noRoles: Array.from(e.target.selectedOptions).map((o) => o.value as RoleCode) } }))}
                    style={{ height: 52, width: 110 }}
                    aria-label="Postes interdits"
                  >
                    {ROLE_CODES.filter((r) => ROLES[r].kind === 'mandatory').map((r) => (
                      <option key={r} value={r}>
                        {ROLES[r].label}
                      </option>
                    ))}
                  </select>
                </td>
                {WEEKDAYS.map((wd) => {
                  const h = p.hours[wd];
                  return (
                    <td key={wd} style={{ minWidth: 150 }}>
                      <div className="row" style={{ gap: 2 }}>
                        <TimeInput value={h?.start} onChange={(v) => setHour(p, wd, 'start', v)} label={`${p.name} ${wd} début`} />
                        <TimeInput value={h?.end} onChange={(v) => setHour(p, wd, 'end', v)} label={`${p.name} ${wd} fin`} />
                      </div>
                      <div className="row" style={{ gap: 2 }}>
                        <span className="muted" style={{ fontSize: 11 }}>
                          fin mission
                        </span>
                        <TimeInput value={h?.missionEnd} onChange={(v) => setHour(p, wd, 'missionEnd', v)} label={`${p.name} ${wd} fin mission`} />
                        {h && (
                          <button className="small ghost" title="Ne travaille pas ce jour" onClick={() => upd(p.id, (x) => ({ ...x, hours: { ...x.hours, [wd]: null } }))}>
                            ✕
                          </button>
                        )}
                      </div>
                    </td>
                  );
                })}
                <td>
                  {p.kind !== 'cpe' && (
                    <button className="small danger" onClick={() => remove(p)}>
                      Supprimer
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.some((p) => p.kind === 'cpe' && WEEKDAYS.some((wd) => !p.hours[wd])) && (
        <div className="issue warning">Horaires de la CPE incomplets : ils ne figurent pas dans les Word et doivent être saisis ici.</div>
      )}
      <div className="row">
        <button className="primary" onClick={() => setAdding(true)} data-testid="add-person">
          + Ajouter une personne
        </button>
        <span className="spacer" />
        <button className="primary" disabled={!dirty} onClick={save} data-testid="people-save">
          Enregistrer
        </button>
      </div>
      {adding && <AddPersonDialog hasTemplates={WEEKDAYS.some((wd) => !!app.templates[wd])} onClose={() => setAdding(false)} onAdd={add} />}
    </div>
  );
}

interface NewPerson {
  name: string;
  days: Partial<Record<Weekday, { start: number; end: number } | null>>;
  addColumns: boolean;
}

function AddPersonDialog(props: { hasTemplates: boolean; onClose: () => void; onAdd: (v: NewPerson) => Promise<void> }) {
  const [name, setName] = useState('');
  const [days, setDays] = useState<NewPerson['days']>(() => Object.fromEntries(WEEKDAYS.map((wd) => [wd, { start: 8 * 60, end: 17 * 60 }])));
  const [addColumns, setAddColumns] = useState(true);
  const [busy, setBusy] = useState(false);
  const bad = WEEKDAYS.some((wd) => {
    const d = days[wd];
    return d && !(d.end > d.start);
  });
  const none = WEEKDAYS.every((wd) => !days[wd]);
  const setDay = (wd: Weekday, v: { start: number; end: number } | null) => setDays((d) => ({ ...d, [wd]: v }));
  const submit = async () => {
    setBusy(true);
    await props.onAdd({ name, days, addColumns: addColumns && props.hasTemplates });
    setBusy(false);
  };
  return (
    <Dialog
      title="Ajouter une personne"
      onClose={props.onClose}
      testId="add-person-dialog"
      footer={
        <>
          <button onClick={props.onClose}>Annuler</button>
          <button className="primary" disabled={!name.trim() || bad || busy} onClick={submit} data-testid="confirm-add-person">
            Ajouter
          </button>
        </>
      }
    >
      <div className="col">
        <label className="col">
          Nom
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Prénom" data-testid="new-person-name" onKeyDown={(e) => e.key === 'Enter' && name.trim() && !bad && submit()} />
        </label>
        <table className="simple">
          <thead>
            <tr>
              <th>Jour</th>
              <th>Travaille</th>
              <th>Début</th>
              <th>Fin</th>
            </tr>
          </thead>
          <tbody>
            {WEEKDAYS.map((wd) => {
              const d = days[wd];
              return (
                <tr key={wd}>
                  <td>{WEEKDAY_LABEL[wd]}</td>
                  <td>
                    <input type="checkbox" checked={!!d} onChange={(e) => setDay(wd, e.target.checked ? { start: 8 * 60, end: 17 * 60 } : null)} aria-label={`Travaille le ${WEEKDAY_LABEL[wd].toLowerCase()}`} data-testid={`new-${wd}-works`} />
                  </td>
                  <td>{d && <TimeInput value={d.start} onChange={(v) => v !== null && setDay(wd, { ...d, start: v })} label={`${WEEKDAY_LABEL[wd]} début`} testId={`new-${wd}-start`} />}</td>
                  <td>{d && <TimeInput value={d.end} onChange={(v) => v !== null && setDay(wd, { ...d, end: v })} label={`${WEEKDAY_LABEL[wd]} fin`} testId={`new-${wd}-end`} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {bad && <div className="issue error">Pour chaque jour travaillé, la fin doit être après le début.</div>}
        {props.hasTemplates && (
          <label className="row">
            <input type="checkbox" checked={addColumns} onChange={(e) => setAddColumns(e.target.checked)} data-testid="new-person-columns" />
            Ajouter sa colonne aux plannings de base des jours travaillés (grisée en dehors de ses horaires)
          </label>
        )}
        {none && <div className="issue warning">Aucun jour travaillé : la personne n’apparaîtra dans aucun planning.</div>}
        <p className="muted" style={{ fontSize: 12 }}>
          Les journées déjà enregistrées ne sont pas modifiées ; utiliser « Nouveau » sous le jour pour repartir du planning de base.
        </p>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------

function blankTemplate(wd: Weekday, people: Person[]): DayTemplate {
  const cols = people
    .filter((p) => p.active && p.kind === 'aed' && p.hours[wd])
    .map((p) => ({ id: `col_${p.id}`, header: p.name.toUpperCase(), kind: 'aed' as const, personId: p.id }));
  const cpe = people.find((p) => p.kind === 'cpe');
  const columns = [...cols, { id: 'col_cpe', header: '', kind: 'cpe' as const, personId: cpe?.id ?? 'cpe' }];
  const rows = [];
  for (let t = 7 * 60 + 30; t < 18 * 60; t += 30) rows.push({ id: `r${t}`, label: fmtRange(t, t + 30), start: t, end: t + 30 });
  return {
    schemaVersion: SCHEMA_VERSION,
    weekday: wd,
    plan: { title: WEEKDAY_LABEL[wd].toUpperCase(), weekday: wd, columns, rows, cells: [], notes: [] },
    infoNotes: [],
    source: { fileName: null, importedAt: new Date().toISOString() },
    issues: [],
  };
}

function TemplatesTab() {
  const app = useApp();
  const [wizard, setWizard] = useState(false);
  const [view, setView] = useState<Weekday | null>(null);
  const [edit, setEdit] = useState<DayTemplate | null>(null);
  const [versions, setVersions] = useState<{ wd: Weekday; list: TemplateRecord[] } | null>(null);

  const saveTemplate = async (t: DayTemplate, people?: Person[]) => {
    if (people) await app.repo.savePeople(app.yearId, people);
    await app.repo.saveTemplate(app.yearId, t);
    await app.reload();
    app.notify(`Modèle du ${WEEKDAY_LABEL[t.weekday].toLowerCase()} enregistré.`);
  };
  const showVersions = async (wd: Weekday) => setVersions({ wd, list: (await app.repo.listTemplateVersions(app.yearId, wd)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });

  return (
    <div className="col">
      <div className="row">
        <button className="primary" onClick={() => setWizard(true)} data-testid="open-import">
          Importer des Word (.docx)
        </button>
        <span className="muted">Un fichier par jour ; le jour est détecté depuis le titre ou le nom du fichier.</span>
      </div>
      <div className="cards">
        {WEEKDAYS.map((wd) => {
          const t = app.templates[wd];
          return (
            <div key={wd} className="panel col" data-testid={`tpl-${wd}`}>
              <strong>{WEEKDAY_LABEL[wd]}</strong>
              {t ? (
                <>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {t.template.source.fileName ?? 'Créé sans Word'} · {new Date(t.createdAt).toLocaleDateString('fr-FR')}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {t.template.plan.columns.length} colonnes · {t.template.plan.rows.length} lignes
                    {t.template.plan.rows.some((r) => r.proposed) && <span className="badge warn">bornes à confirmer</span>}
                  </span>
                  <div className="row">
                    <button className="small" onClick={() => setView(wd)}>
                      Voir
                    </button>
                    <button className="small" onClick={() => setEdit(t.template)}>
                      Modifier
                    </button>
                    <button className="small" onClick={() => showVersions(wd)}>
                      Versions
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="badge warn">Aucun modèle</span>
                  <button className="small" onClick={() => setEdit(blankTemplate(wd, app.people))}>
                    Créer sans Word
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {view && app.templates[view] && (
        <div className="panel">
          <div className="row">
            <strong className="grow">Modèle — {WEEKDAY_LABEL[view]}</strong>
            <button className="small" onClick={() => setView(null)}>
              Fermer
            </button>
          </div>
          {app.templates[view]!.template.issues.map((i, k) => (
            <div key={k} className={`issue ${i.level}`}>
              {i.message}
            </div>
          ))}
          <Timetable plan={app.templates[view]!.template.plan} title={app.templates[view]!.template.plan.title} readOnly showLegend />
        </div>
      )}
      {wizard && <ImportWizard people={app.people} existing={app.templates} onClose={() => setWizard(false)} onSave={saveTemplate} />}
      {edit && (
        <TemplateEditor
          template={edit}
          people={app.people}
          onClose={() => setEdit(null)}
          onSave={async (t) => {
            try {
              await saveTemplate(t);
              setEdit(null);
            } catch (e) {
              app.notify((e as Error).message, 'error');
            }
          }}
        />
      )}
      {versions && (
        <Dialog title={`Versions du modèle — ${WEEKDAY_LABEL[versions.wd]}`} onClose={() => setVersions(null)}>
          <table className="simple" style={{ width: '100%' }}>
            <tbody>
              {versions.list.map((v, k) => (
                <tr key={v.versionId}>
                  <td>{new Date(v.createdAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}</td>
                  <td>{v.template.source.fileName ?? 'Éditeur'}</td>
                  <td>
                    {k === 0 ? (
                      <span className="badge ok">actuelle</span>
                    ) : (
                      <button
                        className="small"
                        onClick={async () => {
                          await saveTemplate(v.template);
                          setVersions(null);
                        }}
                      >
                        Restaurer
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Dialog>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function BackupTab() {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Backup | null>(null);

  const exportJson = async () => {
    setBusy(true);
    try {
      const year = app.years.find((y) => y.id === app.yearId)!;
      const templates: TemplateRecord[] = [];
      for (const wd of WEEKDAYS) templates.push(...(await app.repo.listTemplateVersions(app.yearId, wd)));
      const days = [];
      for (const summary of await app.repo.listDays(app.yearId)) days.push({ summary, versions: await app.repo.listDayVersions(app.yearId, summary.date) });
      const b: Backup = { format: 'cripon-edt-backup', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), yearId: app.yearId, year, people: app.people, rules: app.rules, templates, days };
      download(`cripon-edt-sauvegarde-${app.yearId}-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }));
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const b = JSON.parse(await f.text()) as Backup;
      if (b.format !== 'cripon-edt-backup' || !b.yearId || !Array.isArray(b.people)) throw new Error('Fichier de sauvegarde non reconnu.');
      if (b.schemaVersion > SCHEMA_VERSION) throw new Error('Sauvegarde produite par une version plus récente de l’application.');
      setPending(b);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const restore = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const b = pending;
      await app.repo.saveYear(b.year);
      await app.repo.savePeople(b.yearId, b.people);
      await app.repo.saveRules(b.yearId, { ...DEFAULT_RULES, ...b.rules });
      for (const t of [...b.templates].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) await app.repo.saveTemplate(b.yearId, t.template);
      for (const d of b.days) {
        const vs = [...d.versions].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
        const current = vs.find((v) => v.id === d.summary.currentVersionId);
        for (const v of [...vs.filter((v) => v !== current), ...(current ? [current] : [])]) {
          const { id: _id, ...rest } = v;
          await app.repo.saveDayVersion(b.yearId, rest);
        }
      }
      setPending(null);
      await app.setYear(b.yearId);
      await app.reload();
      app.notify('Sauvegarde restaurée.');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel col">
      <div className="issue warning">La sauvegarde contient des données nominatives : conservez-la sur un support sûr, jamais sur GitHub ni sur un PC partagé.</div>
      <div className="row">
        <button className="primary" onClick={exportJson} disabled={busy} data-testid="backup-export">
          Exporter l’année {app.yearId} (JSON)
        </button>
        <label className="row">
          Restaurer : <input type="file" accept="application/json,.json" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
      </div>
      {pending && (
        <Dialog
          title="Restaurer une sauvegarde"
          onClose={() => setPending(null)}
          footer={
            <>
              <button onClick={() => setPending(null)}>Annuler</button>
              <button className="primary" disabled={busy} onClick={restore}>
                Restaurer
              </button>
            </>
          }
        >
          <p>
            Année {pending.yearId} · {pending.people.length} personnes · {pending.templates.length} versions de modèles · {pending.days.length} journées. Exportée le{' '}
            {new Date(pending.exportedAt).toLocaleString('fr-FR')}.
          </p>
          <p className="muted">Les données sont ajoutées comme nouvelles versions ; rien n’est supprimé.</p>
        </Dialog>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function DiagnosticTab() {
  const app = useApp();
  const [solver, setSolver] = useState<string>('non testé');
  const [testRange, setTestRange] = useState('');
  const test = async () => {
    setSolver('chargement…');
    const { pingSolver } = await import('../../solver/client');
    const t0 = performance.now();
    const r = await pingSolver();
    setSolver(r.ready ? `prêt (${Math.round(performance.now() - t0)} ms)` : `indisponible : ${r.message ?? ''}`);
  };
  const missingCpe = app.people.filter((p) => p.kind === 'cpe' && WEEKDAYS.some((wd) => !p.hours[wd]));
  return (
    <div className="panel col">
      <table className="simple">
        <tbody>
          <tr>
            <th>Stockage</th>
            <td>{app.repo.kind === 'firestore' ? 'Firestore (cache mémoire, aucune persistance locale)' : 'Mémoire (démonstration)'}</td>
          </tr>
          <tr>
            <th>Année active</th>
            <td>{app.yearId}</td>
          </tr>
          <tr>
            <th>Personnes</th>
            <td>
              {app.people.length} ({app.people.filter((p) => p.active).length} actives)
            </td>
          </tr>
          <tr>
            <th>Modèles</th>
            <td>{WEEKDAYS.map((wd) => `${WEEKDAY_LABEL[wd]} ${app.templates[wd] ? '✓' : '✗'}`).join(' · ')}</td>
          </tr>
          <tr>
            <th>Solveur (Web Worker + WebAssembly)</th>
            <td className="row">
              <span data-testid="solver-status">{solver}</span>
              <button className="small" onClick={test} data-testid="solver-test">
                Tester
              </button>
            </td>
          </tr>
          <tr>
            <th>Version</th>
            <td>
              schéma {SCHEMA_VERSION} · {import.meta.env.MODE}
            </td>
          </tr>
        </tbody>
      </table>
      {missingCpe.length > 0 && <div className="issue warning">Horaires CPE à compléter (Paramètres › Personnes).</div>}
      <label className="row">
        Tester une plage horaire : <input value={testRange} onChange={(e) => setTestRange(e.target.value)} placeholder="10h15-10h30" />
        <span className="muted">{testRange ? (parseRange(testRange) ? fmtRange(...parseRange(testRange)!) : 'non reconnue') : ''}</span>
      </label>
    </div>
  );
}

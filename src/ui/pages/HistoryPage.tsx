/** Historique : journées enregistrées, versions, consultation, restauration (nouvelle version). */
import { describeEvent } from '../components/ConstraintsDialog';
import { useEffect, useState } from 'react';
import { longDate } from '../../domain/time';
import type { DayVersion } from '../../domain/types';
import type { DaySummary } from '../../storage/repository';
import { Timetable } from '../components/Timetable';
import { go } from '../router';
import { useApp } from '../state';

export function HistoryPage() {
  const app = useApp();
  const [days, setDays] = useState<DaySummary[]>([]);
  const [date, setDate] = useState<string | null>(null);
  const [versions, setVersions] = useState<DayVersion[]>([]);
  const [view, setView] = useState<DayVersion | null>(null);
  const [filter, setFilter] = useState('');

  const loadDays = () =>
    app.repo
      .listDays(app.yearId)
      .then((d) => setDays(d.sort((a, b) => b.date.localeCompare(a.date))))
      .catch((e) => app.notify(e.message, 'error'));
  useEffect(() => {
    loadDays();
  }, [app.repo, app.yearId]);

  const openDay = async (d: string) => {
    setDate(d);
    setView(null);
    try {
      const v = await app.repo.listDayVersions(app.yearId, d);
      setVersions(v.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const restore = async (v: DayVersion) => {
    const current = days.find((d) => d.date === v.date);
    if (!confirm(`Restaurer la version « ${v.label} » ? Une nouvelle version sera créée ; l’historique est conservé.`)) return;
    try {
      const { id: _id, ...rest } = v;
      await app.repo.saveDayVersion(app.yearId, {
        ...rest,
        createdAt: new Date().toISOString(),
        parentVersionId: current?.currentVersionId ?? v.id,
        label: `Restauration : ${v.label}`,
      });
      app.notify('Version restaurée (nouvelle version créée).');
      await loadDays();
      await openDay(v.date);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const shown = days.filter((d) => !filter || d.date.includes(filter) || longDate(d.date).toLowerCase().includes(filter.toLowerCase()));
  const currentId = days.find((d) => d.date === date)?.currentVersionId;

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row">
        <h1 className="grow">Historique — année {app.yearId}</h1>
        <input placeholder="Filtrer (ex. 2026-12, jeudi)" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="layout-day" style={{ gridTemplateColumns: '320px minmax(0,1fr)' }}>
        <div className="panel col" data-testid="history-days">
          {shown.length === 0 && <div className="muted">Aucune journée enregistrée.</div>}
          {shown.map((d) => (
            <button key={d.date} className={date === d.date ? 'primary' : ''} style={{ textAlign: 'left' }} onClick={() => openDay(d.date)}>
              <div>{longDate(d.date)}</div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                <span className={`badge ${d.status === 'valide' ? 'ok' : 'warn'}`}>{d.status === 'valide' ? 'Validé' : 'Brouillon'}</span> {d.label} ·{' '}
                {new Date(d.updatedAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}
              </div>
            </button>
          ))}
        </div>
        <div className="col">
          {date && (
            <div className="panel">
              <div className="row" style={{ marginBottom: 8 }}>
                <strong className="grow">Versions — {longDate(date)}</strong>
                <button className="primary" onClick={() => go(`jour/${date}`)}>
                  Ouvrir la journée
                </button>
              </div>
              <table className="simple" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Libellé</th>
                    <th>Statut</th>
                    <th>Origine</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {versions.map((v) => (
                    <tr key={v.id}>
                      <td>{new Date(v.createdAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}</td>
                      <td>
                        {v.label} {v.id === currentId && <span className="badge ok">actuelle</span>}
                      </td>
                      <td>{v.status === 'valide' ? 'Validé' : 'Brouillon'}</td>
                      <td>
                        {v.profile === 'REF' ? 'Planning habituel' : v.profile === 'MANUAL' || !v.profile ? 'Édition manuelle' : `Proposition ${v.profile}`}
                        {v.exceptions.length > 0 && <span className="badge warn">{v.exceptions.length} exception(s)</span>}
                      </td>
                      <td className="row">
                        <button className="small" onClick={() => setView(v)}>
                          Voir
                        </button>
                        {v.id !== currentId && (
                          <button className="small" onClick={() => restore(v)}>
                            Restaurer
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {view && (
            <div className="panel">
              <div className="row" style={{ marginBottom: 6 }}>
                <strong className="grow">{view.label}</strong>
                <button className="small" onClick={() => setView(null)}>
                  Fermer
                </button>
              </div>
              {view.constraintsText && <div className="issue info">Contraintes saisies : {view.constraintsText}</div>}
              {view.events.filter((e) => e.type !== 'identity').length > 0 && (
                <div className="issue info" data-testid="history-constraints">
                  Contraintes : {view.events.filter((e) => e.type !== 'identity').map((e) => describeEvent(e, view.people)).join(' · ')}
                </div>
              )}
              {view.exceptions.map((x, k) => (
                <div key={k} className="issue warning">
                  Exception {x.ruleId} : {x.message} — motif : {x.motif}
                </div>
              ))}
              <Timetable plan={view.plan} title={longDate(view.date)} readOnly />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

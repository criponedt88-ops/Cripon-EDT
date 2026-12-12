/** Historique : un planning enregistré par journée (écrasé à chaque sauvegarde), consultation, suppression. */
import { useEffect, useState } from 'react';
import { absenceLabel } from '../../domain/absences';
import { longDate } from '../../domain/time';
import type { DayVersion } from '../../domain/types';
import type { DaySummary } from '../../storage/repository';
import { describeEvent } from '../components/ConstraintsDialog';
import { Timetable } from '../components/Timetable';
import { go } from '../router';
import { useApp } from '../state';

export function HistoryPage() {
  const app = useApp();
  const [days, setDays] = useState<DaySummary[]>([]);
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

  const openView = async (date: string) => {
    try {
      const d = await app.repo.getDay(app.yearId, date);
      setView(d?.version ?? null);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const remove = async (d: DaySummary) => {
    if (!confirm(`Supprimer le planning enregistré du ${longDate(d.date)} ? Cette action est définitive ; le planning de base n’est pas touché.`)) return;
    try {
      await app.repo.deleteDay(app.yearId, d.date);
      if (view?.date === d.date) setView(null);
      app.notify(`Planning du ${longDate(d.date)} supprimé.`);
      await loadDays();
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  // personnes absentes toute la journée : colonnes masquées, comme à l'impression
  const hiddenCols = view ? new Set(view.plan.columns.filter((c) => absenceLabel(c, view.events, view.people) === 'absent(e)').map((c) => c.id)) : undefined;

  const shown = days.filter((d) => !filter || d.date.includes(filter) || longDate(d.date).toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row">
        <h1 className="grow">Historique — année {app.yearId}</h1>
        <input placeholder="Filtrer (ex. 2026-12, jeudi)" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="layout-history">
        <div className="panel col" data-testid="history-days">
          {shown.length === 0 && <div className="muted">Aucune journée enregistrée.</div>}
          {shown.map((d) => (
            <div key={d.date} className={`history-item ${view?.date === d.date ? 'active' : ''}`} data-testid="history-item">
              <button className="ghost grow" style={{ textAlign: 'left' }} onClick={() => openView(d.date)} title="Voir le planning enregistré">
                <div>{longDate(d.date)}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  <span className={`badge ${d.status === 'valide' ? 'ok' : 'warn'}`}>{d.status === 'valide' ? 'Validé' : 'Brouillon'}</span> {d.label} ·{' '}
                  {new Date(d.updatedAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}
                </div>
              </button>
              <button className="small" onClick={() => go(`jour/${d.date}`)} title="Ouvrir la journée pour la modifier">
                Ouvrir
              </button>
              <button className="icon-btn trash" onClick={() => remove(d)} aria-label={`Supprimer le planning du ${longDate(d.date)}`} title="Supprimer ce planning" data-testid="delete-day">
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h2v-8h-2z" />
                </svg>
              </button>
            </div>
          ))}
        </div>
        <div className="col">
          {view && (
            <div className="panel">
              <div className="row" style={{ marginBottom: 6 }}>
                <strong className="grow">
                  {longDate(view.date)} — {view.label}
                </strong>
                <button className="primary small" onClick={() => go(`jour/${view.date}`)}>
                  Ouvrir la journée
                </button>
                <button className="small" onClick={() => setView(null)}>
                  Fermer
                </button>
              </div>
              {view.events.filter((e) => e.type !== 'identity').length > 0 && (
                <div className="issue info" data-testid="history-constraints">
                  Contraintes : {view.events.filter((e) => e.type !== 'identity').map((e) => describeEvent(e, view.people)).join(' · ')}
                </div>
              )}
              <Timetable plan={view.plan} title={longDate(view.date)} readOnly hiddenCols={hiddenCols} />
            </div>
          )}
          {!view && shown.length > 0 && <p className="muted">Cliquer sur une journée pour voir son planning enregistré.</p>}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { WEEKDAYS, WEEKDAY_LABEL, longDate, nextDateFor, todayParis, weekdayOf } from '../../domain/time';
import type { DaySummary } from '../../storage/repository';
import { useApp } from '../state';
import { go } from '../router';

export function HomePage() {
  const app = useApp();
  const today = todayParis();
  const todayWd = weekdayOf(today);
  const [picked, setPicked] = useState(today);
  const [days, setDays] = useState<DaySummary[]>([]);
  useEffect(() => {
    app.repo.listDays(app.yearId).then(setDays).catch((e) => app.notify(e.message, 'error'));
  }, [app.repo, app.yearId]);
  const missing = WEEKDAYS.filter((wd) => !app.templates[wd]);

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row">
        <h1 className="grow">Choisir une journée</h1>
        <span className="muted">Aujourd’hui : {longDate(today)} (Europe/Paris)</span>
      </div>
      {missing.length > 0 && (
        <div className="issue warning">
          Modèle manquant pour : {missing.map((m) => WEEKDAY_LABEL[m]).join(', ')}. <a href="#/parametres/modeles">Créer le modèle (Paramètres → Modèles → Nouveau)</a>.
        </div>
      )}
      <div className="cards">
        {WEEKDAYS.map((wd) => {
          const date = nextDateFor(wd, today);
          const saved = days.find((d) => d.date === date);
          return (
            <div key={wd} className="daycol">
              <button className={`daycard ${wd === todayWd ? 'today' : ''}`} onClick={() => go(`jour/${date}`)} data-testid={`day-${wd}`} disabled={!app.templates[wd]}>
                <div className="big">{WEEKDAY_LABEL[wd]}</div>
                <div className="muted">{longDate(date)}</div>
                <div style={{ marginTop: 6 }}>
                  {wd === todayWd && <span className="badge ok">Aujourd’hui</span>}{' '}
                  {saved ? <span className={`badge ${saved.status === 'valide' ? 'ok' : 'warn'}`}>{saved.status === 'valide' ? 'Modifié · validé' : 'Modifié · brouillon'}</span> : <span className="badge">Planning habituel</span>}
                </div>
              </button>
              <button
                className="small"
                disabled={!app.templates[wd]}
                data-testid={`new-${wd}`}
                title="Repartir du planning de base enregistré"
                onClick={() => {
                  if (saved && !confirm(`Un planning modifié existe déjà pour le ${longDate(date)}. Repartir du planning de base ? Il sera remplacé à la prochaine sauvegarde.`)) return;
                  go(`jour/${date}/nouveau`);
                }}
              >
                Nouveau
              </button>
            </div>
          );
        })}
      </div>
      <div className="panel row">
        <label>
          Autre date :
          <input type="date" value={picked} onChange={(e) => setPicked(e.target.value)} data-testid="date-picker" />
        </label>
        <button
          onClick={() => {
            const wd = weekdayOf(picked);
            if (!wd) return app.notify('Cette date tombe un week-end.', 'error');
            if (!app.templates[wd]) return app.notify(`Aucun modèle pour le ${WEEKDAY_LABEL[wd]}.`, 'error');
            go(`jour/${picked}`);
          }}
        >
          Ouvrir
        </button>
        <span className="muted">{weekdayOf(picked) ? longDate(picked) : 'Week-end'}</span>
      </div>
      <div className="panel">
        <h2>Journées récentes</h2>
        {days.length === 0 ? (
          <p className="muted">Aucune journée enregistrée pour {app.yearId}.</p>
        ) : (
          <table className="form">
            <tbody>
              {days.slice(0, 10).map((d) => (
                <tr key={d.date}>
                  <td>
                    <a href={`#/jour/${d.date}`}>{longDate(d.date)}</a>
                  </td>
                  <td>
                    <span className={`badge ${d.status === 'valide' ? 'ok' : 'warn'}`}>{d.status === 'valide' ? 'Validé' : 'Brouillon'}</span>
                  </td>
                  <td className="muted">{d.label}</td>
                  <td className="muted">{new Date(d.updatedAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p>
          <a href="#/historique">Tout l’historique</a>
        </p>
      </div>
    </div>
  );
}

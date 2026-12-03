import { useState } from 'react';
import { fmtRange } from '../../domain/time';
import type { Person, Solution } from '../../domain/types';
import type { GenerateResult } from '../../solver/generate';
import { Timetable } from './Timetable';
import { Dialog } from './widgets';

const STATUS_LABEL: Record<string, string> = {
  optimal: 'Optimum prouvé',
  feasible: 'Meilleure solution trouvée (non prouvée optimale)',
  reference: 'Planning habituel',
  timeout: 'Délai dépassé',
  error: 'Rejetée',
};

function SolutionCard(props: { s: Solution; people: Person[]; recommended?: boolean; onChoose: () => void; onPreview: () => void }) {
  const { s } = props;
  const name = (id: string) => props.people.find((p) => p.id === id)?.name ?? id;
  const mand = s.deficits.filter((d) => d.mandatory);
  const sec = s.deficits.filter((d) => !d.mandatory);
  const title = s.mode === 'extreme' ? 'Candidat mode extrême' : s.profile === 'A' ? 'A — Préserver la CPE' : 'B — Préserver les EDT';
  return (
    <div className={`solcard ${props.recommended ? 'recommended' : ''} ${s.mode === 'extreme' ? 'extreme' : ''}`} data-testid={`solution-${s.id}`}>
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>
          {title}
        </h3>
        {props.recommended && <span className="badge ok">Recommandée</span>}
        {s.mode === 'extreme' && <span className="badge warn">Concessions</span>}
      </div>
      <div className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>
        {STATUS_LABEL[s.status] ?? s.status} — {s.statusDetail}
      </div>
      <div className="metric">
        <span>Couverture obligatoire</span>
        <strong className={mand.length ? 'badge err' : 'badge ok'}>{mand.length ? `${mand.length} manquant(s), ${s.stats.mandatoryMissingMinutes} min` : 'complète'}</strong>
      </div>
      <div className="metric">
        <span>Minutes AED modifiées</span>
        <strong>{s.stats.aedChangedMinutes}</strong>
      </div>
      <div className="metric">
        <span>Minutes CPE ajoutées</span>
        <strong>
          {s.stats.cpeAddedMinutes} ({s.stats.cpeAddedMissions} mission(s))
        </strong>
      </div>
      <div className="metric">
        <span>Changements</span>
        <strong>{s.changes.length}</strong>
      </div>
      <div className="metric">
        <span>Permanences</span>
        <span style={{ fontSize: 12 }}>
          {Object.entries(s.stats.permsByPerson)
            .map(([p, n]) => `${name(p)} ${n}`)
            .join(' · ')}
        </span>
      </div>
      {mand.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <strong style={{ fontSize: 12 }}>Postes non couverts :</strong>
          <ul style={{ margin: '2px 0', paddingLeft: 18, fontSize: 12 }}>
            {mand.map((d) => (
              <li key={d.missionId}>
                ⚠ {d.label} {fmtRange(d.start, d.end)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {sec.length > 0 && (
        <div style={{ marginTop: 6, fontSize: 12 }}>
          <strong>Suppressions secondaires proposées ({sec.length})</strong> — à confirmer
        </div>
      )}
      {s.concessions.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <strong style={{ fontSize: 12 }}>Concessions :</strong>
          <ul style={{ margin: '2px 0', paddingLeft: 18, fontSize: 12 }}>
            {s.concessions.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <button onClick={props.onPreview}>Aperçu</button>
        <span className="spacer" />
        <button className="primary" onClick={props.onChoose} data-testid={`choose-${s.id}`}>
          Choisir {s.mode === 'extreme' ? 'ce candidat' : s.profile}
        </button>
      </div>
    </div>
  );
}

export interface ChooseResult {
  solution: Solution;
  /** suppressions secondaires refusées : restent « à pourvoir » non obligatoires */
  refused: string[];
  /** relancer en protégeant les secondaires refusées */
  rerun: boolean;
}

export function Comparator(props: { result: GenerateResult; people: Person[]; onClose: () => void; onChoose: (c: ChooseResult) => void }) {
  const { result } = props;
  const [preview, setPreview] = useState<Solution | null>(null);
  const [confirming, setConfirming] = useState<Solution | null>(null);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [concessionsOk, setConcessionsOk] = useState(false);
  const all = [...result.solutions, ...result.extreme];

  const choose = (s: Solution) => {
    const sec = s.deficits.filter((d) => !d.mandatory);
    if (sec.length === 0 && s.mode === 'normal') return props.onChoose({ solution: s, refused: [], rerun: false });
    setAccepted(new Set());
    setConcessionsOk(false);
    setConfirming(s);
  };

  return (
    <Dialog title="Comparer les propositions" onClose={props.onClose} wide testId="comparator">
      {result.notes.map((n) => (
        <div key={n} className="issue info" style={{ marginBottom: 6 }}>
          {n}
        </div>
      ))}
      {all.length === 0 ? (
        <div className="issue error">Aucune proposition valide. La dernière version est conservée ; voir les conflits ci-dessus.</div>
      ) : (
        <div className="compare">
          {all.map((s, i) => (
            <SolutionCard key={s.id} s={s} people={props.people} recommended={i === 0 && s.mode === 'normal'} onChoose={() => choose(s)} onPreview={() => setPreview(s)} />
          ))}
        </div>
      )}
      <p className="muted" style={{ fontSize: 12 }}>
        Calcul : {Math.round(result.elapsedMs)} ms. Une « meilleure solution trouvée » n’est pas une preuve d’optimalité. La CPE valide toujours le résultat avant usage.
      </p>
      {preview && (
        <Dialog title={`Aperçu — ${preview.id}`} onClose={() => setPreview(null)} wide>
          <Timetable plan={preview.plan} readOnly showLegend />
          <h3 style={{ marginTop: 12 }}>Explication des changements</h3>
          <ul style={{ fontSize: 12.5 }}>
            {preview.changes.slice(0, 80).map((c, i) => (
              <li key={i}>
                <strong>{props.people.find((p) => p.id === c.person)?.name ?? c.person}</strong> {fmtRange(c.start, c.end)} : « {c.before || '—'} » → « {c.after || '—'} ». {c.reason}
                {c.cascade && <span className="muted"> (cascade)</span>}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {confirming && (
        <Dialog
          title="Confirmer les suppressions et concessions"
          onClose={() => setConfirming(null)}
          footer={
            <>
              <button onClick={() => props.onChoose({ solution: confirming, refused: confirming.deficits.filter((d) => !d.mandatory && !accepted.has(d.missionId)).map((d) => d.missionId), rerun: true })} disabled={confirming.deficits.filter((d) => !d.mandatory).every((d) => accepted.has(d.missionId))}>
                Relancer en protégeant les refusées
              </button>
              <button
                className="primary"
                disabled={confirming.mode === 'extreme' && !concessionsOk}
                onClick={() => props.onChoose({ solution: confirming, refused: confirming.deficits.filter((d) => !d.mandatory && !accepted.has(d.missionId)).map((d) => d.missionId), rerun: false })}
                data-testid="confirm-choice"
              >
                Appliquer
              </button>
            </>
          }
        >
          {confirming.mode === 'extreme' && (
            <div className="col" style={{ marginBottom: 10 }}>
              <strong>Concessions du mode extrême</strong>
              <ul>
                {confirming.concessions.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <label>
                <input type="checkbox" checked={concessionsOk} onChange={(e) => setConcessionsOk(e.target.checked)} data-testid="accept-concessions" />
                J’accepte ces concessions pour la journée
              </label>
            </div>
          )}
          {confirming.deficits.some((d) => !d.mandatory) && (
            <>
              <p>Chaque suppression secondaire est une proposition. Les suppressions refusées restent affichées « à pourvoir » (non obligatoires) ou peuvent être protégées en relançant le calcul.</p>
              <div className="row" style={{ marginBottom: 6 }}>
                <button className="small" onClick={() => setAccepted(new Set(confirming.deficits.filter((d) => !d.mandatory).map((d) => d.missionId)))} data-testid="accept-all-secondary">
                  Tout accepter
                </button>
                <button className="small" onClick={() => setAccepted(new Set())}>
                  Tout refuser
                </button>
              </div>
              {confirming.deficits
                .filter((d) => !d.mandatory)
                .map((d) => (
                  <label key={d.missionId} style={{ display: 'flex' }}>
                    <input type="checkbox" checked={accepted.has(d.missionId)} onChange={(e) => {
                      const n = new Set(accepted);
                      if (e.target.checked) n.add(d.missionId);
                      else n.delete(d.missionId);
                      setAccepted(n);
                    }} />
                    Accepter la suppression : {d.label} {fmtRange(d.start, d.end)}
                  </label>
                ))}
            </>
          )}
        </Dialog>
      )}
    </Dialog>
  );
}

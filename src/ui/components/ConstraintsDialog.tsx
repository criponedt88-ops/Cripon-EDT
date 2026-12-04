import { useState } from 'react';
import { ROLES } from '../../domain/roles';
import { fmt, fmtRange, longDate, type Minute, type Weekday } from '../../domain/time';
import type { DayEvent, Person, Plan } from '../../domain/types';
import { Dialog, TimeInput } from './widgets';

export interface ConstraintsValue {
  text: string;
  events: DayEvent[];
}

interface StaffRow {
  personId: string;
  absent: boolean;
  start: Minute | null;
  end: Minute | null;
}



export function describeEvent(e: DayEvent, people: Person[]): string {
  const n = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  switch (e.type) {
    case 'absence':
      return e.allDay ? `${n(e.person)} absent(e) toute la journée` : `${n(e.person)} absent(e) ${fmtRange(e.start, e.end)}`;
    case 'arrival':
      return `${n(e.person)} arrive à ${fmt(e.at)}`;
    case 'departure':
      return `${n(e.person)} part à ${fmt(e.at)}`;
    case 'unavailable':
      return `${n(e.person)} indisponible ${fmtRange(e.start, e.end)}`;
    case 'replacement':
      return `${e.name} remplace ${n(e.for)}${e.start !== undefined && e.end !== undefined ? ` ${fmtRange(e.start, e.end)}` : ''}`;
    case 'addPerson':
      return `Ajout de ${e.name} ${fmtRange(e.start, e.end)}`;
    case 'forceRole':
      return `${n(e.person)} affecté(e) à « ${ROLES[e.role].label} » ${fmtRange(e.start, e.end)}${e.suggestion ? ' (suggestion à confirmer)' : ''}`;
    case 'forbidRole':
      return `${n(e.person)} : pas de « ${ROLES[e.role].label} »`;
    case 'cpeAbsent':
      return 'CPE absente';
    case 'mealMove':
      return `${n(e.person)} : déplacement du repas autorisé`;
    case 'regenerateFrom':
      return `Régénération à partir de ${fmt(e.at)}`;
    case 'identity':
      return `Colonne commune : ${n(e.person)}`;
  }
}

/**
 * Contraintes du jour : personnel absent, arrivées tardives et départs anticipés.
 * « Appliquer les contraintes » met en évidence les créneaux non assurés ; la suite
 * se fait à la main, par glisser-déposer dans le planning.
 */
export function ConstraintsDialog(props: {
  date: string;
  weekday: Weekday;
  plan: Plan;
  people: Person[];
  initial: ConstraintsValue;
  onClose: () => void;
  onApply: (v: ConstraintsValue) => void;
}) {
  const { plan, people, weekday } = props;
  const columns = plan.columns.filter((c) => c.personId);
  const shared = plan.columns.find((c) => c.candidates);
  const init = props.initial.events.filter((e) => e.id.startsWith('f_'));
  const hours = (pid: string) => people.find((p) => p.id === pid)?.hours[weekday] ?? null;

  const [identity, setIdentity] = useState<string | null>(() => {
    const ev = init.find((e) => e.type === 'identity');
    return ev && ev.type === 'identity' ? ev.person : shared?.personId ?? null;
  });
  const [cpeAbsent, setCpeAbsent] = useState(init.some((e) => e.type === 'cpeAbsent'));
  const [staff, setStaff] = useState<StaffRow[]>(() =>
    people
      .filter((p) => columns.some((c) => c.personId === p.id || c.candidates?.includes(p.id)) && p.kind === 'aed')
      .map((p) => {
        const h = hours(p.id);
        const arr = init.find((e) => e.type === 'arrival' && e.person === p.id);
        const dep = init.find((e) => e.type === 'departure' && e.person === p.id);
        return {
          personId: p.id,
          absent: init.some((e) => e.type === 'absence' && e.person === p.id),
          start: arr && arr.type === 'arrival' ? arr.at : h?.start ?? null,
          end: dep && dep.type === 'departure' ? dep.at : h?.end ?? null,
        };
      }),
  );

  const events = (): DayEvent[] => {
    const out: DayEvent[] = [];
    if (shared?.candidates && identity) out.push({ id: 'f_identity', type: 'identity', person: identity });
    if (cpeAbsent) out.push({ id: 'f_cpe', type: 'cpeAbsent' });
    for (const s of staff) {
      if (shared?.candidates?.includes(s.personId) && identity && s.personId !== identity) continue;
      const h = hours(s.personId);
      if (s.absent) {
        out.push({ id: `f_abs_${s.personId}`, type: 'absence', person: s.personId, allDay: true });
        continue;
      }
      if (s.start !== null && h && s.start > h.start) out.push({ id: `f_arr_${s.personId}`, type: 'arrival', person: s.personId, at: s.start });
      if (s.end !== null && h && s.end < h.end) out.push({ id: `f_dep_${s.personId}`, type: 'departure', person: s.personId, at: s.end });
    }
    return out;
  };
  const n = events().filter((e) => e.type !== 'identity').length;

  return (
    <Dialog
      title={`Contraintes — ${longDate(props.date)}`}
      onClose={props.onClose}
      wide
      testId="constraints-dialog"
      footer={
        <>
          <span className="muted grow" style={{ alignSelf: 'center' }}>
            {n === 0 ? 'Aucune absence : le planning habituel est conservé.' : `${n} contrainte(s) : les créneaux non assurés seront mis en évidence.`}
          </span>
          <button className="primary" onClick={() => props.onApply({ text: '', events: events() })} data-testid="apply-constraints">
            Appliquer les contraintes
          </button>
        </>
      }
    >
      <div className="col">
        <div className="section" style={{ borderTop: 'none', marginTop: 0, paddingTop: 0 }}>
          <h3>Personnel prévu et horaires</h3>
          {shared?.candidates && (
            <div className="row" style={{ marginBottom: 6 }}>
              <span>Colonne commune « {shared.header} » :</span>
              {shared.candidates.map((c) => (
                <label key={c}>
                  <input type="radio" name="identity" checked={identity === c} onChange={() => setIdentity(c)} />
                  {people.find((p) => p.id === c)?.name ?? c}
                </label>
              ))}
            </div>
          )}
          <table className="form">
            <thead>
              <tr>
                <th>Personne</th>
                <th>Absent(e)</th>
                <th>Arrivée</th>
                <th>Départ</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((s, i) => {
                const p = people.find((x) => x.id === s.personId)!;
                const hidden = shared?.candidates?.includes(s.personId) && identity !== s.personId;
                if (hidden) return null;
                const upd = (patch: Partial<StaffRow>) => setStaff(staff.map((x, k) => (k === i ? { ...x, ...patch } : x)));
                return (
                  <tr key={s.personId}>
                    <td>{p.name}</td>
                    <td>
                      <input type="checkbox" checked={s.absent} onChange={(e) => upd({ absent: e.target.checked })} aria-label={`${p.name} absent`} data-testid={`absent-${p.id}`} />
                    </td>
                    <td>
                      <TimeInput value={s.start} onChange={(v) => upd({ start: v })} disabled={s.absent} label={`Arrivée ${p.name}`} />
                    </td>
                    <td>
                      <TimeInput value={s.end} onChange={(v) => upd({ end: v })} disabled={s.absent} label={`Départ ${p.name}`} />
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td>CPE</td>
                <td>
                  <input type="checkbox" checked={cpeAbsent} onChange={(e) => setCpeAbsent(e.target.checked)} aria-label="CPE absente" data-testid="absent-cpe" />
                </td>
                <td colSpan={2} className="muted">
                  Horaires CPE : voir Paramètres › Personnes
                </td>
              </tr>
            </tbody>
          </table>
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            Ne pas saisir de motif d’absence (non enregistré). Après application, faire glisser les créneaux mis en évidence vers une autre personne : les créneaux des deux personnes sont intervertis sur les mêmes horaires.
          </p>
        </div>
      </div>
    </Dialog>
  );
}

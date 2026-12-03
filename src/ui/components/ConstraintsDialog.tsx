import { useMemo, useState } from 'react';
import { parseConstraints } from '../../constraints/parserFR';
import { ROLES, ROLE_CODES, type RoleCode } from '../../domain/roles';
import { uid } from '../../domain/text';
import { fmt, fmtRange, longDate, type Minute, type Weekday } from '../../domain/time';
import type { DayEvent, ParseProblem, Person, Plan } from '../../domain/types';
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
  mealMove: boolean;
}

interface ExtraRow {
  id: string;
  kind: 'replacement' | 'addPerson';
  name: string;
  personId?: string;
  for?: string;
  start: Minute | null;
  end: Minute | null;
}

interface WindowRow {
  id: string;
  personId: string;
  start: Minute | null;
  end: Minute | null;
  role?: RoleCode;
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

function EventCard(props: { ev: DayEvent; people: Person[]; onChange: (e: DayEvent) => void; onDelete: () => void }) {
  const { ev, people } = props;
  const set = (patch: Record<string, unknown>) => props.onChange({ ...ev, ...patch } as DayEvent);
  const personSel = (field: string, value: string) => (
    <select value={value} onChange={(e) => set({ [field]: e.target.value })} aria-label="Personne">
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
  return (
    <div className={`evcard ${'suggestion' in ev && ev.suggestion ? 'suggest' : ''}`} data-testid="event-card">
      <strong style={{ minWidth: 200 }}>{describeEvent(ev, people)}</strong>
      {'person' in ev && personSel('person', ev.person)}
      {ev.type === 'replacement' && (
        <>
          <span className="muted">remplace</span>
          {personSel('for', ev.for)}
          <TimeInput value={ev.start} onChange={(v) => set({ start: v ?? undefined })} label="Début" />
          <TimeInput value={ev.end} onChange={(v) => set({ end: v ?? undefined })} label="Fin" />
        </>
      )}
      {(ev.type === 'arrival' || ev.type === 'departure' || ev.type === 'regenerateFrom') && <TimeInput value={ev.at} onChange={(v) => v !== null && set({ at: v })} label="Heure" />}
      {(ev.type === 'unavailable' || ev.type === 'forceRole' || ev.type === 'addPerson' || (ev.type === 'absence' && !ev.allDay)) && (
        <>
          <TimeInput value={ev.start} onChange={(v) => v !== null && set({ start: v })} label="Début" />
          <TimeInput value={ev.end} onChange={(v) => v !== null && set({ end: v })} label="Fin" />
        </>
      )}
      {(ev.type === 'forceRole' || ev.type === 'forbidRole') && (
        <select value={ev.role} onChange={(e) => set({ role: e.target.value })} aria-label="Poste">
          {ROLE_CODES.filter((r) => r !== 'REPAS' && r !== 'INFOS').map((r) => (
            <option key={r} value={r}>
              {ROLES[r].label}
            </option>
          ))}
        </select>
      )}
      {'suggestion' in ev && ev.suggestion && (
        <button className="small" onClick={() => set({ suggestion: false })}>
          Confirmer
        </button>
      )}
      <span className="spacer" />
      <button className="small danger" onClick={props.onDelete} aria-label="Supprimer la contrainte">
        Supprimer
      </button>
    </div>
  );
}

function problemKey(p: ParseProblem, i: number): string {
  return `${i}:${p.kind}:${p.text}`;
}

export function ConstraintsDialog(props: {
  date: string;
  weekday: Weekday;
  plan: Plan;
  people: Person[];
  initial: ConstraintsValue;
  canRegenerate: boolean;
  onClose: () => void;
  onUseReference: () => void;
  onGenerate: (v: ConstraintsValue) => void;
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
          mealMove: init.some((e) => e.type === 'mealMove' && e.person === p.id),
        };
      }),
  );
  const [extras, setExtras] = useState<ExtraRow[]>(() =>
    init
      .filter((e) => e.type === 'replacement' || e.type === 'addPerson')
      .map((e) =>
        e.type === 'replacement'
          ? { id: e.id, kind: 'replacement' as const, name: e.name, personId: e.personId, for: e.for, start: e.start ?? null, end: e.end ?? null }
          : e.type === 'addPerson'
            ? { id: e.id, kind: 'addPerson' as const, name: e.name, personId: e.personId, start: e.start, end: e.end }
            : (null as never),
      ),
  );
  const [unavail, setUnavail] = useState<WindowRow[]>(() => init.filter((e) => e.type === 'unavailable').map((e) => (e.type === 'unavailable' ? { id: e.id, personId: e.person, start: e.start, end: e.end } : (null as never))));
  const [forced, setForced] = useState<WindowRow[]>(() => init.filter((e) => e.type === 'forceRole').map((e) => (e.type === 'forceRole' ? { id: e.id, personId: e.person, start: e.start, end: e.end, role: e.role } : (null as never))));
  const [regen, setRegen] = useState<Minute | null>(() => {
    const e = init.find((x) => x.type === 'regenerateFrom');
    return e && e.type === 'regenerateFrom' ? e.at : null;
  });
  const [text, setText] = useState(props.initial.text);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [overrides, setOverrides] = useState<Record<string, DayEvent | null>>({});

  const parsed = useMemo(() => parseConstraints(text, { people, plan }), [text, people, plan]);
  const textEvents: { key: string; ev: DayEvent }[] = [];
  parsed.sentences.forEach((s, si) =>
    s.events.forEach((ev, ei) => {
      const key = `${si}:${ei}`;
      const o = overrides[key];
      if (o === null) return;
      textEvents.push({ key, ev: o ?? ev });
    }),
  );
  const problems = parsed.problems.map((p, i) => ({ p, key: problemKey(p, i) }));
  const blocking = problems.filter(({ key }) => !excluded.has(key));
  const unconfirmed = textEvents.filter(({ ev }) => 'suggestion' in ev && ev.suggestion);

  const formEvents = (): DayEvent[] => {
    const out: DayEvent[] = [];
    if (shared && identity && identity !== shared.personId) out.push({ id: 'f_identity', type: 'identity', person: identity });
    if (shared && identity && identity === shared.personId && shared.candidates) out.push({ id: 'f_identity', type: 'identity', person: identity });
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
      if (s.mealMove) out.push({ id: `f_meal_${s.personId}`, type: 'mealMove', person: s.personId });
    }
    for (const x of extras) {
      if (!x.name.trim()) continue;
      if (x.kind === 'replacement' && x.for) out.push({ id: x.id, type: 'replacement', for: x.for, name: x.name.trim(), ...(x.personId ? { personId: x.personId } : {}), ...(x.start !== null ? { start: x.start } : {}), ...(x.end !== null ? { end: x.end } : {}) });
      if (x.kind === 'addPerson' && x.start !== null && x.end !== null) out.push({ id: x.id, type: 'addPerson', name: x.name.trim(), ...(x.personId ? { personId: x.personId } : {}), start: x.start, end: x.end });
    }
    for (const u of unavail) if (u.start !== null && u.end !== null && u.end > u.start) out.push({ id: u.id, type: 'unavailable', person: u.personId, start: u.start, end: u.end });
    for (const f of forced) if (f.start !== null && f.end !== null && f.role) out.push({ id: f.id, type: 'forceRole', person: f.personId, role: f.role, start: f.start, end: f.end });
    if (regen !== null && props.canRegenerate) out.push({ id: 'f_regen', type: 'regenerateFrom', at: regen });
    return out;
  };

  const allEvents = () => [...formEvents(), ...textEvents.map((t) => t.ev)];
  const aeds = people.filter((p) => p.kind === 'aed' && p.active);
  const presentPeople = people.filter((p) => columns.some((c) => c.personId === p.id || c.candidates?.includes(p.id)));
  const canGenerate = blocking.length === 0 && unconfirmed.length === 0;

  return (
    <Dialog
      title={`Contraintes — ${longDate(props.date)}`}
      onClose={props.onClose}
      wide
      testId="constraints-dialog"
      footer={
        <>
          <span className="muted grow" style={{ alignSelf: 'center' }}>
            {blocking.length > 0
              ? `${blocking.length} point(s) à corriger ou exclure avant de générer.`
              : unconfirmed.length > 0
                ? `${unconfirmed.length} suggestion(s) à confirmer.`
                : `${allEvents().length} contrainte(s) prête(s).`}
          </span>
          <button onClick={props.onUseReference} data-testid="use-reference">
            Utiliser le planning habituel
          </button>
          <button className="primary" disabled={!canGenerate} onClick={() => props.onGenerate({ text, events: allEvents() })} data-testid="generate">
            Générer les propositions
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
                <th>Repas déplaçable</th>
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
                    <td>
                      <input type="checkbox" checked={s.mealMove} onChange={(e) => upd({ mealMove: e.target.checked })} disabled={s.absent} aria-label={`Repas déplaçable ${p.name}`} />
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td>CPE</td>
                <td>
                  <input type="checkbox" checked={cpeAbsent} onChange={(e) => setCpeAbsent(e.target.checked)} aria-label="CPE absente" />
                </td>
                <td colSpan={3} className="muted">
                  Horaires CPE : voir Paramètres › Personnes
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="section">
          <h3>Imprévus en français</h3>
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setOverrides({});
              setExcluded(new Set());
            }}
            placeholder="Ex. : Bastien part à 14h et Camille reste au bureau le matin. Morgan absent, Léa le remplace de 8h à 16h."
            data-testid="constraints-text"
          />
          <p className="muted" style={{ fontSize: 12 }}>
            Interprétation locale, sans service externe. Ne pas saisir de motif d’absence (non enregistré).
          </p>
          <div className="col">
            {textEvents.map(({ key, ev }) => (
              <EventCard key={key} ev={ev} people={presentPeople.length ? [...presentPeople, ...aeds.filter((a) => !presentPeople.includes(a))] : people} onChange={(e) => setOverrides({ ...overrides, [key]: e })} onDelete={() => setOverrides({ ...overrides, [key]: null })} />
            ))}
            {problems.map(({ p, key }) => (
              <div key={key} className={`problem ${excluded.has(key) ? 'excluded' : ''}`} data-testid="parse-problem">
                <span className="grow">⚠ {p.message}</span>
                {p.choices?.map((c) =>
                  c.value === 'confirm' ? (
                    <button key={c.value} className="small" onClick={() => setExcluded(new Set([...excluded, key]))}>
                      Confirmer
                    </button>
                  ) : (
                    <button key={c.value} className="small" onClick={() => setText(text.replace(p.text, c.label))}>
                      {c.label}
                    </button>
                  ),
                )}
                {!p.choices?.some((c) => c.value === 'confirm') && (
                  <button className="small" onClick={() => setExcluded(new Set([...excluded, key]))} disabled={excluded.has(key)}>
                    Exclure
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="section">
          <h3>Remplaçants et personnes ajoutées</h3>
          {extras.map((x, i) => {
            const upd = (patch: Partial<ExtraRow>) => setExtras(extras.map((y, k) => (k === i ? { ...y, ...patch } : y)));
            return (
              <div className="row" key={x.id} style={{ marginBottom: 4 }}>
                <select value={x.kind} onChange={(e) => upd({ kind: e.target.value as ExtraRow['kind'] })} aria-label="Type">
                  <option value="replacement">Remplaçant</option>
                  <option value="addPerson">Personne ajoutée</option>
                </select>
                <input placeholder="Nom" value={x.name} onChange={(e) => upd({ name: e.target.value, personId: aeds.find((a) => a.name === e.target.value)?.id })} list="aed-names" />
                {x.kind === 'replacement' && (
                  <>
                    <span>remplace</span>
                    <select value={x.for ?? ''} onChange={(e) => upd({ for: e.target.value })} aria-label="Personne remplacée">
                      <option value="">—</option>
                      {presentPeople.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <TimeInput value={x.start} onChange={(v) => upd({ start: v })} label="Début" />
                <TimeInput value={x.end} onChange={(v) => upd({ end: v })} label="Fin" />
                <button className="small danger" onClick={() => setExtras(extras.filter((_y, k) => k !== i))}>
                  Retirer
                </button>
              </div>
            );
          })}
          <datalist id="aed-names">
            {aeds.map((a) => (
              <option key={a.id} value={a.name} />
            ))}
          </datalist>
          <button className="small" onClick={() => setExtras([...extras, { id: uid('f_x'), kind: 'replacement', name: '', start: null, end: null }])}>
            + Ajouter
          </button>
          <p className="muted" style={{ fontSize: 12 }}>
            Un remplaçant hérite du planning de l’absent, ajusté à ses disponibilités. Un agent hors jour n’est ajouté que manuellement.
          </p>
        </div>

        <div className="section row" style={{ alignItems: 'flex-start' }}>
          <div className="col grow">
            <h3>Indisponibilités</h3>
            {unavail.map((u, i) => (
              <div className="row" key={u.id}>
                <select value={u.personId} onChange={(e) => setUnavail(unavail.map((x, k) => (k === i ? { ...x, personId: e.target.value } : x)))} aria-label="Personne">
                  {presentPeople.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <TimeInput value={u.start} onChange={(v) => setUnavail(unavail.map((x, k) => (k === i ? { ...x, start: v } : x)))} label="Début" />
                <TimeInput value={u.end} onChange={(v) => setUnavail(unavail.map((x, k) => (k === i ? { ...x, end: v } : x)))} label="Fin" />
                <button className="small danger" onClick={() => setUnavail(unavail.filter((_x, k) => k !== i))}>
                  ✕
                </button>
              </div>
            ))}
            <button className="small" onClick={() => presentPeople[0] && setUnavail([...unavail, { id: uid('f_u'), personId: presentPeople[0].id, start: null, end: null }])}>
              + Indisponibilité
            </button>
          </div>
          <div className="col grow">
            <h3>Missions imposées</h3>
            {forced.map((f, i) => (
              <div className="row" key={f.id}>
                <select value={f.personId} onChange={(e) => setForced(forced.map((x, k) => (k === i ? { ...x, personId: e.target.value } : x)))} aria-label="Personne">
                  {presentPeople.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select value={f.role} onChange={(e) => setForced(forced.map((x, k) => (k === i ? { ...x, role: e.target.value as RoleCode } : x)))} aria-label="Poste">
                  {ROLE_CODES.filter((r) => r !== 'REPAS' && r !== 'INFOS').map((r) => (
                    <option key={r} value={r}>
                      {ROLES[r].label}
                    </option>
                  ))}
                </select>
                <TimeInput value={f.start} onChange={(v) => setForced(forced.map((x, k) => (k === i ? { ...x, start: v } : x)))} label="Début" />
                <TimeInput value={f.end} onChange={(v) => setForced(forced.map((x, k) => (k === i ? { ...x, end: v } : x)))} label="Fin" />
                <button className="small danger" onClick={() => setForced(forced.filter((_x, k) => k !== i))}>
                  ✕
                </button>
              </div>
            ))}
            <button className="small" onClick={() => presentPeople[0] && setForced([...forced, { id: uid('f_f'), personId: presentPeople[0].id, start: null, end: null, role: 'PERM' }])}>
              + Mission imposée
            </button>
          </div>
        </div>

        {props.canRegenerate && (
          <div className="section row">
            <h3 style={{ margin: 0 }}>Régénération partielle</h3>
            <label>
              <input type="checkbox" checked={regen !== null} onChange={(e) => setRegen(e.target.checked ? Math.max(7 * 60 + 30, Math.round((new Date().getHours() * 60 + new Date().getMinutes()) / 5) * 5) : null)} />
              Figer le passé avant
            </label>
            <TimeInput value={regen} onChange={setRegen} label="Heure de reprise" disabled={regen === null} />
            <span className="muted">Les cases passées et validées sont conservées.</span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

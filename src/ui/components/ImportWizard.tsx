/** Assistant d'import Word : aperçu, anomalies, correspondance des personnes, horaires, bornes proposées. */
import { useState } from 'react';
import { WEEKDAYS, WEEKDAY_LABEL, fmtRange, type Weekday } from '../../domain/time';
import type { DayHours, DayTemplate, Person } from '../../domain/types';
import { readDocx } from '../../import/docxParser';
import { normalizeDocument, type ImportResult } from '../../import/normalizer';
import { Timetable } from './Timetable';
import { Dialog, TimeInput } from './widgets';

interface Draft {
  fileName: string;
  result: ImportResult;
  /** id détecté → id existant choisi (ou lui-même) */
  mapping: Record<string, string>;
  hours: Record<string, DayHours | null>;
  confirmedRows: Set<string>;
  weekday: Weekday;
}

export function ImportWizard(props: { people: Person[]; existing: Partial<Record<Weekday, unknown>>; onClose: () => void; onSave: (template: DayTemplate, people: Person[]) => Promise<void> }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [idx, setIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    const out: Draft[] = [];
    for (const f of Array.from(files)) {
      try {
        const raw = await readDocx(await f.arrayBuffer());
        const result = normalizeDocument(raw, f.name, props.people);
        const mapping: Record<string, string> = {};
        for (const p of result.people) mapping[p.id] = p.id;
        out.push({ fileName: f.name, result, mapping, hours: { ...result.hours }, confirmedRows: new Set(), weekday: result.template.weekday });
      } catch (e) {
        setError(`${f.name} : ${(e as Error).message}`);
      }
    }
    setDrafts(out);
    setIdx(0);
  };

  const d = drafts[idx];
  const upd = (patch: Partial<Draft>) => setDrafts((all) => all.map((x, i) => (i === idx ? { ...x, ...patch } : x)));

  const save = async () => {
    if (!d) return;
    setBusy(true);
    try {
      const tpl: DayTemplate = JSON.parse(JSON.stringify(d.result.template));
      tpl.weekday = d.weekday;
      tpl.plan.weekday = d.weekday;
      // correspondances de personnes
      for (const c of tpl.plan.columns) {
        if (c.personId) c.personId = d.mapping[c.personId] ?? c.personId;
        if (c.candidates) c.candidates = c.candidates.map((id) => d.mapping[id] ?? id);
      }
      // bornes proposées confirmées
      for (const r of tpl.plan.rows) if (r.proposed && d.confirmedRows.has(r.id)) delete r.proposed;
      // personnes + horaires du jour
      const byId = new Map(props.people.map((p) => [p.id, JSON.parse(JSON.stringify(p)) as Person]));
      for (const p of d.result.people) {
        const target = d.mapping[p.id] ?? p.id;
        const person = byId.get(target) ?? { ...p, id: target, hours: {} };
        person.hours = { ...person.hours, [d.weekday]: d.hours[p.id] ?? person.hours[d.weekday] ?? null };
        byId.set(target, person);
      }
      await props.onSave(tpl, [...byId.values()]);
      const rest = drafts.filter((_, i) => i !== idx);
      setDrafts(rest);
      setIdx(0);
      if (!rest.length) props.onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const proposed = d?.result.template.plan.rows.filter((r) => r.proposed) ?? [];
  const unconfirmed = proposed.filter((r) => !d.confirmedRows.has(r.id));
  const missingHours = d ? d.result.people.filter((p) => !d.hours[p.id]) : [];

  return (
    <Dialog
      title="Importer des plannings Word (.docx)"
      onClose={props.onClose}
      wide
      testId="import-wizard"
      footer={
        d && (
          <>
            <span className="muted grow">
              Fichier {idx + 1}/{drafts.length}
            </span>
            <button onClick={props.onClose}>Fermer</button>
            <button className="primary" disabled={busy} onClick={save} data-testid="import-save">
              {props.existing[d.weekday] ? 'Remplacer le modèle (nouvelle version)' : 'Enregistrer le modèle'}
            </button>
          </>
        )
      }
    >
      <div className="col">
        <div className="issue info">
          Les fichiers sont lus localement dans le navigateur ; seul le modèle normalisé est enregistré dans votre base Firestore. Ne déposez jamais ces fichiers nominatifs sur GitHub.
        </div>
        <input type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple onChange={(e) => onFiles(e.target.files)} data-testid="import-file" />
        {error && <div className="issue error">{error}</div>}
        {drafts.length > 1 && (
          <div className="row">
            {drafts.map((x, i) => (
              <button key={i} className={i === idx ? 'primary small' : 'small'} onClick={() => setIdx(i)}>
                {x.fileName}
              </button>
            ))}
          </div>
        )}
        {d && (
          <>
            <div className="row">
              <strong>Jour détecté :</strong>
              <select value={d.weekday} onChange={(e) => upd({ weekday: e.target.value as Weekday })} aria-label="Jour">
                {WEEKDAYS.map((w) => (
                  <option key={w} value={w}>
                    {WEEKDAY_LABEL[w]}
                  </option>
                ))}
              </select>
              <span className="muted">
                {d.result.template.plan.columns.length} colonnes · {d.result.template.plan.rows.length} lignes · {d.result.template.plan.cells.length} cases
              </span>
            </div>
            {d.result.template.issues.length > 0 && (
              <div className="issues">
                {d.result.template.issues.map((i, k) => (
                  <div key={k} className={`issue ${i.level}`}>
                    {i.message}
                  </div>
                ))}
              </div>
            )}
            {d.result.template.infoNotes.length > 0 && (
              <div className="issue info">
                Notes informatives séparées des missions : {d.result.template.infoNotes.join(' · ')}
              </div>
            )}
            <h3>Personnes et horaires ({WEEKDAY_LABEL[d.weekday]})</h3>
            <table className="simple">
              <thead>
                <tr>
                  <th>Détecté</th>
                  <th>Correspond à</th>
                  <th>Début</th>
                  <th>Fin</th>
                  <th>Fin de mission</th>
                </tr>
              </thead>
              <tbody>
                {d.result.people.map((p) => {
                  const h = d.hours[p.id];
                  const isNew = !props.people.some((x) => x.id === p.id);
                  const setH = (k: keyof DayHours, v: number | null) => {
                    const base: DayHours = h ?? { start: 8 * 60, end: 17 * 60 };
                    const next = { ...base, [k]: v ?? undefined } as DayHours;
                    if (k === 'missionEnd' && v === null) delete next.missionEnd;
                    upd({ hours: { ...d.hours, [p.id]: next } });
                  };
                  return (
                    <tr key={p.id}>
                      <td>
                        {p.kind === 'cpe' ? 'CPE' : p.name} {isNew && <span className="badge">nouveau</span>}
                      </td>
                      <td>
                        <select value={d.mapping[p.id]} onChange={(e) => upd({ mapping: { ...d.mapping, [p.id]: e.target.value } })} aria-label={`Correspondance ${p.name}`}>
                          <option value={p.id}>{isNew ? 'Créer cette fiche' : p.name}</option>
                          {props.people
                            .filter((x) => x.id !== p.id && x.kind === p.kind)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td>
                        <TimeInput value={h?.start} onChange={(v) => setH('start', v)} label={`Début ${p.name}`} />
                      </td>
                      <td>
                        <TimeInput value={h?.end} onChange={(v) => setH('end', v)} label={`Fin ${p.name}`} />
                      </td>
                      <td>
                        <TimeInput value={h?.missionEnd} onChange={(v) => setH('missionEnd', v)} label={`Fin de mission ${p.name}`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {missingHours.length > 0 && (
              <div className="issue warning">
                Horaires non déduits pour : {missingHours.map((p) => (p.kind === 'cpe' ? 'CPE' : p.name)).join(', ')}. Les horaires de la CPE ne figurent pas dans le Word : saisissez-les ici ou dans Paramètres › Personnes.
              </div>
            )}
            {proposed.length > 0 && (
              <>
                <h3>Bornes proposées à confirmer</h3>
                <div className="col">
                  {proposed.map((r) => (
                    <label key={r.id} className="row">
                      <input
                        type="checkbox"
                        checked={d.confirmedRows.has(r.id)}
                        onChange={(e) => {
                          const s = new Set(d.confirmedRows);
                          if (e.target.checked) s.add(r.id);
                          else s.delete(r.id);
                          upd({ confirmedRows: s });
                        }}
                      />
                      {r.label || fmtRange(r.start, r.end)} → {fmtRange(r.start, r.end)} {r.note && <span className="muted">({r.note})</span>}
                    </label>
                  ))}
                  {unconfirmed.length > 0 && <div className="muted">Les bornes non confirmées restent marquées « proposées » (modifiables plus tard dans l’éditeur de modèle).</div>}
                </div>
              </>
            )}
            <h3>Aperçu</h3>
            <Timetable plan={d.result.template.plan} title={d.result.template.plan.title} readOnly />
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Paramètres → Créneaux horaires et Postes. */
import { useEffect, useState } from 'react';
import {
  appendSlot,
  defaultPostes,
  newPosteId,
  POSTE_PALETTE,
  removeSlot,
  setFirstStart,
  setSlotEnd,
  slotsFor,
  slotsFromRows,
  splitSlot,
  type Poste,
  type Slot,
  type SlotsConfig,
} from '../../domain/config';
import { fmt, fmtRange, WEEKDAYS, WEEKDAY_LABEL, type Weekday } from '../../domain/time';
import { TimeInput } from '../components/widgets';
import { useApp } from '../state';

// ---------------------------------------------------------------------------

export function SlotsTab() {
  const app = useApp();
  const initial = (): Record<Weekday, Slot[]> => Object.fromEntries(WEEKDAYS.map((wd) => [wd, slotsFor(wd, app.slots, app.templates[wd]?.template.plan)])) as Record<Weekday, Slot[]>;
  const [days, setDays] = useState<Record<Weekday, Slot[]>>(initial);
  const [wd, setWd] = useState<Weekday>('lundi');
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDays(initial());
    setDirty(false);
  }, [app.slots, app.templates]);

  const slots = days[wd];
  const change = (fn: (s: Slot[]) => Slot[]) => {
    try {
      const next = fn(slots);
      setDays((d) => ({ ...d, [wd]: next }));
      setDirty(true);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };
  const copyToAll = () => {
    if (!confirm(`Copier les créneaux du ${WEEKDAY_LABEL[wd].toLowerCase()} vers tous les autres jours ?`)) return;
    setDays((d) => Object.fromEntries(WEEKDAYS.map((x) => [x, d[wd].map((s) => ({ ...s }))])) as Record<Weekday, Slot[]>);
    setDirty(true);
  };
  const fromTemplate = () => {
    const t = app.templates[wd];
    if (!t) return;
    setDays((d) => ({ ...d, [wd]: slotsFromRows(t.template.plan.rows) }));
    setDirty(true);
  };
  const save = async () => {
    try {
      const data: SlotsConfig = { ...days };
      await app.repo.saveConfig(app.yearId, 'creneaux', { days: data });
      await app.reload();
      app.notify('Créneaux horaires enregistrés.');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  return (
    <div className="panel col" data-testid="slots-tab">
      <div className="issue info">
        Créneaux des modèles : saisir l’heure de fin de chaque créneau, le suivant commence automatiquement à cette heure. Ils servent à créer les nouveaux modèles (Paramètres → Modèles → Nouveau) ; les modèles existants ne sont pas modifiés.
      </div>
      <div className="row">
        {WEEKDAYS.map((x) => (
          <button key={x} className={x === wd ? 'active' : undefined} onClick={() => setWd(x)} data-testid={`slots-day-${x}`}>
            {WEEKDAY_LABEL[x]}
          </button>
        ))}
      </div>
      <table className="simple slots-table" data-testid="slots-table">
        <thead>
          <tr>
            <th>N°</th>
            <th>Début</th>
            <th>Fin</th>
            <th>Créneau</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {slots.map((s, i) => (
            <tr key={`${wd}-${i}-${s.start}`} data-testid="slot-row">
              <td className="muted">{i + 1}</td>
              <td>
                {i === 0 ? (
                  <TimeInput value={s.start} onChange={(v) => v !== null && change((x) => setFirstStart(x, v))} label="Début du premier créneau" testId="slot-first-start" />
                ) : (
                  <span className="muted" title="Début = fin du créneau précédent">
                    {fmt(s.start)}
                  </span>
                )}
              </td>
              <td>
                <TimeInput value={s.end} onChange={(v) => v !== null && change((x) => setSlotEnd(x, i, v))} label={`Fin du créneau ${i + 1}`} testId={`slot-end-${i}`} />
              </td>
              <td>{fmtRange(s.start, s.end)}</td>
              <td className="row" style={{ gap: 4 }}>
                <button className="small" onClick={() => change((x) => splitSlot(x, i))} title="Couper ce créneau en deux" data-testid={`slot-split-${i}`}>
                  Diviser
                </button>
                <button className="small danger" disabled={slots.length <= 1} onClick={() => change((x) => removeSlot(x, i))} title="Supprimer ce créneau (le précédent s’allonge)" data-testid={`slot-remove-${i}`}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button onClick={() => change(appendSlot)} data-testid="slot-append">
          + Ajouter un créneau à la fin
        </button>
        <button onClick={copyToAll}>Copier vers les autres jours</button>
        {app.templates[wd] && <button onClick={fromTemplate}>Reprendre les créneaux du modèle actuel</button>}
        <span className="spacer" />
        {dirty && <span className="badge warn">Modifications non enregistrées</span>}
        <button className="primary" disabled={!dirty} onClick={save} data-testid="slots-save">
          Enregistrer
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ColorPicker(props: { value: string; onChange: (c: string) => void; label: string }) {
  return (
    <div className="row color-picker" style={{ gap: 4 }}>
      {POSTE_PALETTE.map((c) => (
        <button key={c} className={`swatch ${props.value.toLowerCase() === c.toLowerCase() ? 'on' : ''}`} style={{ background: c }} onClick={() => props.onChange(c)} aria-label={`${props.label} : ${c}`} title={c} />
      ))}
      <input type="color" value={props.value || '#ffffff'} onChange={(e) => props.onChange(e.target.value.toUpperCase())} aria-label={`${props.label} : couleur libre`} title="Couleur libre" />
      <button className={`small ${props.value ? '' : 'active'}`} onClick={() => props.onChange('')}>
        Aucune
      </button>
    </div>
  );
}

export function PostesTab() {
  const app = useApp();
  const [list, setList] = useState<Poste[]>(app.postes);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(POSTE_PALETTE[0]);
  useEffect(() => {
    setList(app.postes);
    setDirty(false);
  }, [app.postes]);

  const upd = (id: string, patch: Partial<Poste>) => {
    setList((l) => l.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    setDirty(true);
  };
  const dup = (label: string, id?: string) => list.some((p) => p.id !== id && p.label.trim().toLowerCase() === label.trim().toLowerCase());
  const add = () => {
    const label = name.trim();
    if (!label) return;
    if (dup(label)) return app.notify(`Le poste « ${label} » existe déjà.`, 'error');
    setList((l) => [...l, { id: newPosteId(label, l), label, color }]);
    setName('');
    setDirty(true);
  };
  const remove = (p: Poste) => {
    if (!confirm(`Supprimer le poste « ${p.label} » ? Il disparaît de la boîte à outils et ne sera plus coloré ; les plannings déjà faits ne changent pas.`)) return;
    setList((l) => l.filter((x) => x.id !== p.id));
    setDirty(true);
  };
  const invalid = list.some((p) => !p.label.trim() || dup(p.label, p.id));
  const save = async () => {
    try {
      await app.repo.saveConfig(app.yearId, 'postes', { list: list.map((p) => ({ ...p, label: p.label.trim() })) });
      await app.reload();
      app.notify('Postes enregistrés.');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };
  const restore = () => {
    if (!confirm('Revenir à la liste de postes d’origine ? Les postes créés seront retirés.')) return;
    setList(defaultPostes());
    setDirty(true);
  };

  return (
    <div className="panel col" data-testid="postes-tab">
      <div className="issue info">La couleur d’un poste s’applique partout où son nom apparaît dans les plannings, à l’écran et à l’impression. Les postes de la liste forment les boutons de la boîte à outils.</div>
      <table className="simple postes-table">
        <thead>
          <tr>
            <th>Couleur</th>
            <th>Poste (texte écrit dans les cases)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.id} data-testid="poste-row">
              <td style={{ minWidth: 70 }}>
                <button className="swatch big" style={{ background: p.color || 'transparent' }} onClick={() => setOpen(open === p.id ? null : p.id)} aria-label={`Couleur de ${p.label}`} title="Changer la couleur" data-testid="poste-color">
                  {p.color ? '' : '—'}
                </button>
              </td>
              <td>
                <input value={p.label} onChange={(e) => upd(p.id, { label: e.target.value })} aria-label="Nom du poste" style={{ width: 'min(420px, 100%)' }} className={!p.label.trim() || dup(p.label, p.id) ? 'bad' : undefined} />
                {open === p.id && <ColorPicker value={p.color} onChange={(c) => upd(p.id, { color: c })} label={p.label} />}
              </td>
              <td>
                <button className="small danger" onClick={() => remove(p)} aria-label={`Supprimer le poste ${p.label}`} data-testid="poste-delete">
                  Supprimer
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {invalid && <div className="issue error">Chaque poste doit avoir un nom, sans doublon.</div>}
      <div className="panel col" style={{ background: 'var(--panel2)' }}>
        <strong>Nouveau poste</strong>
        <div className="row">
          <input placeholder="Nom du poste (ex. Infirmerie)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} data-testid="poste-new-name" />
          <span className="swatch big" style={{ background: color || 'transparent' }} />
          <button className="primary" disabled={!name.trim()} onClick={add} data-testid="poste-add">
            Créer le poste
          </button>
        </div>
        <ColorPicker value={color} onChange={setColor} label="Couleur du nouveau poste" />
      </div>
      <div className="row">
        <button className="ghost" onClick={restore}>
          Revenir à la liste d’origine
        </button>
        <span className="spacer" />
        {dirty && <span className="badge warn">Modifications non enregistrées</span>}
        <button className="primary" disabled={!dirty || invalid} onClick={save} data-testid="postes-save">
          Enregistrer
        </button>
      </div>
    </div>
  );
}

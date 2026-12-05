/** Écran du jour : contraintes (absences), puis édition manuelle du planning par glisser-déposer. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { absenceLabel, uncoveredCells } from '../../domain/absences';
import * as E from '../../domain/edit';
import { fmt, fmtRange, longDate, weekdayOf } from '../../domain/time';
import type { DayVersion, GridRow, Para, Person, Plan } from '../../domain/types';
import { APOURVOIR_COL } from '../../solver/assemble';
import { CellEditor, type EditAction } from '../components/CellEditor';
import { ConstraintsDialog, describeEvent, type ConstraintsValue } from '../components/ConstraintsDialog';
import { Legend, Timetable, type SwapMove, type TimeRange } from '../components/Timetable';
import { Dialog } from '../components/widgets';
import { go } from '../router';
import { useApp } from '../state';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** `fresh` : nouveau planning à partir du modèle de base (la sauvegarde existante sera écrasée). */
export function DayPage({ date, fresh = false }: { date: string; fresh?: boolean }) {
  const app = useApp();
  const weekday = weekdayOf(date);
  const tpl = weekday ? app.templates[weekday] ?? null : null;
  const reference = tpl?.template.plan ?? null;

  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<DayVersion | null>(null);
  const [people, setPeople] = useState<Person[]>(app.people);
  const [hist, setHist] = useState<E.EditHistory | null>(null);
  const [constraints, setConstraints] = useState<ConstraintsValue>({ text: '', events: [] });
  const [dirty, setDirty] = useState(false);

  const [showConstraints, setShowConstraints] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [ranges, setRanges] = useState<TimeRange[]>([]);
  const [emptySel, setEmptySel] = useState<{ col: string; row: GridRow } | null>(null);
  const [swapFrom, setSwapFrom] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<Para[] | null>(null);
  const [saveDlg, setSaveDlg] = useState<{ label: string } | null>(null);
  const [printDlg, setPrintDlg] = useState(false);
  const [printing, setPrinting] = useState(false);
  /** Colonnes d'absents masquées une à une (bouton « − ») */
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [toolboxOpen, setToolboxOpen] = useState(true);
  const gridRef = useRef<HTMLDivElement>(null);

  // ---- chargement
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await app.repo.getDay(app.yearId, date);
        if (!alive) return;
        if (d && !fresh) {
          const v = d.version;
          setSaved(v);
          setPeople(mergePeople(v.people, app.people));
          setHist(E.historyInit(v.plan));
          setConstraints({ text: v.constraintsText, events: v.events });
        } else if (reference) {
          setHist(E.historyInit(clone(reference)));
          setShowConstraints(true);
        }
      } catch (e) {
        app.notify((e as Error).message, 'error');
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [date]);

  const plan = hist?.present ?? null;

  // ---- créneaux non assurés (absences)
  const uncovered = useMemo(() => (plan ? uncoveredCells(plan, constraints.events, people) : new Set<string>()), [plan, constraints.events, people]);
  const absentCols = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of plan?.columns ?? []) {
      const l = absenceLabel(c, constraints.events, people);
      if (l) m.set(c.id, l);
    }
    return m;
  }, [plan, constraints.events, people]);

  const pendingCount = plan?.cells.filter((c) => c.pending).length ?? 0;
  /** Colonnes des personnes absentes toute la journée */
  const fullAbsent = useMemo(() => new Set([...absentCols].filter(([, l]) => l === 'absent(e)').map(([id]) => id)), [absentCols]);
  // seules les colonnes encore absentes restent masquées (un remplaçant fait réapparaître la colonne)
  const hiddenAbsents = useMemo(() => new Set([...hidden].filter((id) => fullAbsent.has(id))), [hidden, fullAbsent]);
  const allHidden = fullAbsent.size > 0 && hiddenAbsents.size === fullAbsent.size;
  const hiddenCols = printing ? fullAbsent : hiddenAbsents.size ? hiddenAbsents : undefined;
  const showColumn = (id: string) => setHidden((h) => new Set([...h].filter((x) => x !== id)));
  const hasAPourvoir = !!plan?.columns.some((c) => c.id === APOURVOIR_COL);
  const visibleCount = (plan?.columns.length ?? 0) - (hiddenCols?.size ?? 0);
  const sideWidth = !toolboxOpen ? 40 : visibleCount >= 9 ? 240 : visibleCount >= 7 ? 270 : 320;

  // ---- édition
  const apply = useCallback(
    (fn: (p: Plan) => Plan, label: string) => {
      setHist((h) => {
        if (!h) return h;
        try {
          const next = fn(h.present);
          if (next === h.present) return h;
          setDirty(true);
          return E.historyPush(h, next, label);
        } catch (e) {
          setTimeout(() => app.notify(e instanceof E.EditError ? e.message : `Édition impossible : ${(e as Error).message}`, 'error'), 0);
          return h;
        }
      });
    },
    [app],
  );

  const header = (col: string) => plan?.columns.find((x) => x.id === col)?.header || 'CPE';
  const selCell = plan?.cells.find((c) => c.id === selected) ?? null;

  const onAction = (a: EditAction) => {
    if (!plan) return;
    const c = selCell;
    switch (a.kind) {
      case 'add':
        apply((p) => E.addCell(p, a.col, a.start, a.end, a.text), `Ajout ${fmtRange(a.start, a.end)}`);
        setEmptySel(null);
        return;
      case 'copy':
        if (c) {
          setClipboard(clone(c.paras));
          app.notify('Case copiée.');
        }
        return;
      case 'swapMode':
        setSwapFrom(c ? c.id : null);
        return;
    }
    if (!c) return;
    const tag = `${header(c.col)} ${fmtRange(c.start, c.end)}`;
    switch (a.kind) {
      case 'text':
        return apply((p) => E.setCellText(p, c.id, a.text), `Texte modifié (${tag})`);
      case 'times':
        return apply((p) => E.setCellTimes(p, c.id, a.start, a.end), `Horaires ${tag} → ${fmtRange(a.start, a.end)}`);
      case 'validate':
        return apply((p) => E.validateCell(p, c.id), `Validé ${tag}`);
      case 'unlock':
        return apply((p) => E.unlockCell(p, c.id), `Déverrouillé ${tag}`);
      case 'split':
        return apply((p) => E.splitCell(p, c.id, a.at), `Scindé ${tag} à ${fmt(a.at)}`);
      case 'mergeNext': {
        const next = plan.cells.filter((x) => x.col === c.col && x.start === c.end)[0];
        if (!next) return app.notify('Aucune case contiguë en dessous dans cette colonne.', 'error');
        return apply((p) => E.mergeCells(p, c.id, next.id), `Fusion ${tag}`);
      }
      case 'paste':
        if (clipboard) apply((p) => E.pasteInto(p, c.id, clipboard), `Collé (${tag})`);
        return;
      case 'delete':
        setSelected(null);
        return apply((p) => E.deleteCell(p, c.id), `Vidé ${tag}`);
    }
  };

  const onCellClick = (cell: { id: string; col: string }) => {
    setRanges([]);
    if (swapFrom && swapFrom !== cell.id) {
      const a = swapFrom;
      setSwapFrom(null);
      apply((p) => E.swapCells(p, a, cell.id), 'Échange de deux cases');
      setSelected(cell.id);
      return;
    }
    setSelected(cell.id);
    setEmptySel(null);
  };

  const onSwapRanges = (moves: SwapMove[]) => {
    if (!moves.length) return;
    setSelected(null);
    setEmptySel(null);
    setRanges([]);
    const label = moves.length === 1 ? `${header(moves[0].from)} ↔ ${header(moves[0].to)} ${fmtRange(moves[0].start, moves[0].end)}` : `${moves.length} plages → ${header(moves[0].to)}`;
    apply((p) => E.swapRanges(p, moves), `Interverti ${label}`);
  };

  /** Touche Suppr : vide les blocs sélectionnés (plages ou case cliquée). */
  const deleteSelection = () => {
    if (!plan) return;
    if (ranges.length) {
      const n = ranges.length;
      apply((p) => E.clearRanges(p, ranges), n === 1 ? `Vidé ${header(ranges[0].col)} ${fmtRange(ranges[0].start, ranges[0].end)}` : `${n} blocs vidés`);
      setRanges([]);
      return;
    }
    const c = selCell;
    if (!c || c.dark) return;
    setSelected(null);
    apply((p) => E.clearRanges(p, [{ col: c.col, start: c.start, end: c.end }]), `Vidé ${header(c.col)} ${fmtRange(c.start, c.end)}`);
  };
  const deleteRef = useRef(deleteSelection);
  deleteRef.current = deleteSelection;

  /** Réinitialiser : retour au planning de base (contraintes du jour conservées, annulable). */
  const resetPlan = () => {
    if (!reference) return;
    if (!confirm('Réinitialiser le planning à partir du planning de base ? Toutes les modifications de la journée sont retirées (les contraintes du jour sont conservées). Ctrl+Z pour annuler.')) return;
    setSelected(null);
    setEmptySel(null);
    setRanges([]);
    apply(() => clone(reference), 'Réinitialisation');
  };

  const toggleAPourvoir = () => {
    if (!plan) return;
    if (!hasAPourvoir) {
      apply(E.addAPourvoir, 'Colonne « À pourvoir » ajoutée');
      return;
    }
    const n = plan.cells.filter((c) => c.col === APOURVOIR_COL && !c.dark).length;
    if (n && !confirm(`La colonne « À pourvoir » contient ${n} créneau(x) : la retirer quand même ? Ces créneaux seront supprimés.`)) return;
    if (selCell?.col === APOURVOIR_COL) setSelected(null);
    if (emptySel?.col === APOURVOIR_COL) setEmptySel(null);
    setRanges((r) => r.filter((x) => x.col !== APOURVOIR_COL));
    apply((p) => E.removeColumn(p, APOURVOIR_COL), 'Colonne « À pourvoir » retirée');
  };

  // ---- contraintes : mise en évidence des créneaux non assurés
  const applyConstraints = (v: ConstraintsValue) => {
    setShowConstraints(false);
    const changed = JSON.stringify(v.events) !== JSON.stringify(constraints.events);
    setConstraints(v);
    if (changed) setDirty(true);
    const n = plan ? uncoveredCells(plan, v.events, people).size : 0;
    app.notify(n ? `${n} créneau(x) non assuré(s) mis en évidence : les faire glisser vers une autre personne.` : 'Aucun créneau non assuré.');
  };

  // ---- sauvegarde
  const doSave = async () => {
    if (!plan || !weekday || !saveDlg) return;
    const status: DayVersion['status'] = pendingCount === 0 ? 'valide' : 'brouillon';
    const edited = JSON.stringify(plan) !== JSON.stringify(reference);
    try {
      const v = await app.repo.saveDayVersion(app.yearId, {
        schemaVersion: 1,
        date,
        yearId: app.yearId,
        weekday,
        templateVersionId: tpl?.versionId ?? null,
        people,
        plan,
        constraintsText: '',
        events: constraints.events,
        status,
        deficits: [],
        exceptions: saved?.exceptions ?? [],
        solverStatus: 'reference',
        profile: edited ? 'MANUAL' : 'REF',
        createdAt: new Date().toISOString(),
        parentVersionId: saved?.id ?? null,
        label: saveDlg.label.trim() || (status === 'valide' ? 'Version validée' : 'Brouillon'),
      });
      setSaved(v);
      setSaveDlg(null);
      if (fresh) history.replaceState(null, '', `#/jour/${date}`);
      setDirty(false);
      app.notify(status === 'valide' ? 'Version validée enregistrée.' : `Brouillon enregistré (${pendingCount} case(s) non validée(s)).`);
    } catch (e) {
      app.notify(`${(e as Error).message} Vos modifications restent à l’écran.`, 'error');
    }
  };

  // ---- impression : absents masqués, une seule page A4, couleurs des postes
  useEffect(() => {
    const before = () => {
      flushSync(() => setPrinting(true));
      fitToPage(gridRef.current);
    };
    const after = () => {
      unfit(gridRef.current);
      setPrinting(false);
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      unfit(gridRef.current);
    };
  }, []);
  const doPrint = () => {
    setPrintDlg(false);
    setTimeout(() => window.print(), 50);
  };

  // ---- raccourcis
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setHist((h) => (h ? (e.shiftKey ? E.redo(h) : E.undo(h)) : h));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        setHist((h) => (h ? E.redo(h) : h));
      } else if (e.key === 'Escape') {
        setSelected(null);
        setSwapFrom(null);
        setEmptySel(null);
        setRanges([]);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  // ---- rendu
  if (!weekday) return <div className="issue error">Date invalide ou week-end : {date}. <a href="#/">Retour</a></div>;
  if (!loaded) return <div className="muted">Chargement…</div>;
  if (!plan || !reference)
    return (
      <div className="issue warning">
        Aucun modèle pour ce jour. <a href="#/parametres/modeles">Importer le planning Word du jour</a>.
      </div>
    );

  const title = longDate(date);
  const absents = constraints.events.filter((e) => e.type !== 'identity');

  return (
    <div>
      <div className="row noprint" style={{ marginBottom: 8 }}>
        <h1 className="grow" style={{ margin: 0 }}>
          {title}
        </h1>
        {saved ? <span className={`badge ${saved.status === 'valide' ? 'ok' : 'warn'}`}>{saved.status === 'valide' ? 'Validé' : 'Brouillon'}</span> : <span className="badge">Non enregistré</span>}
        {dirty && <span className="badge warn">Modifications non enregistrées</span>}
        {uncovered.size > 0 && (
          <span className="badge err" data-testid="uncovered-count">
            {uncovered.size} créneau(x) non assuré(s)
          </span>
        )}
      </div>
      <div className="toolbar noprint">
        <button className="primary" onClick={() => setShowConstraints(true)} data-testid="open-constraints">
          Contraintes du jour
        </button>
        <span className="sep" />
        <button onClick={() => setHist((h) => (h ? E.undo(h) : h))} disabled={!hist?.past.length} title="Ctrl+Z">
          Annuler
        </button>
        <button onClick={() => setHist((h) => (h ? E.redo(h) : h))} disabled={!hist?.future.length} title="Ctrl+Y">
          Rétablir
        </button>
        <button onClick={resetPlan} data-testid="reset">
          Réinitialiser
        </button>
        {pendingCount > 0 && (
          <button onClick={() => apply(E.validateAll, 'Tout valider')} data-testid="validate-all">
            Tout valider ({pendingCount})
          </button>
        )}
        <span className="sep" />
        <button className={hasAPourvoir ? 'active' : undefined} onClick={toggleAPourvoir} aria-pressed={hasAPourvoir} data-testid="toggle-apourvoir" title="Ajouter ou retirer la colonne des créneaux à pourvoir">
          À pourvoir
        </button>
        {fullAbsent.size > 0 && (
          <button className={allHidden ? 'active' : undefined} onClick={() => setHidden(allHidden ? new Set() : new Set(fullAbsent))} aria-pressed={allHidden} data-testid="hide-absents">
            {allHidden ? 'Afficher les absents' : 'Masquer les absents'}
          </button>
        )}
        <span className="sep" />
        <button className="primary" onClick={() => setSaveDlg({ label: '' })} data-testid="save">
          Sauvegarder
        </button>
        <button onClick={() => setPrintDlg(true)} data-testid="print">
          Imprimer
        </button>
        <span className="spacer" />
        <button className="ghost" onClick={() => (dirty && !confirm('Quitter sans enregistrer ?') ? null : go(''))}>
          ← Accueil
        </button>
      </div>
      {absents.length > 0 && (
        <div className="issue info noprint" data-testid="constraints-summary">
          {absents.map((e) => describeEvent(e, people)).join(' · ')}
        </div>
      )}
      {swapFrom && <div className="issue info noprint">Échange : cliquer la case cible (Échap pour annuler).</div>}
      {ranges.length > 0 && (
        <div className="issue info noprint selection-bar" data-testid="selection-bar">
          {ranges.length} bloc(s) sélectionné(s) : les faire glisser vers une autre personne, ou Suppr pour les vider. Maj + clic pour ajouter ou retirer un bloc, Échap pour désélectionner.
        </div>
      )}
      <div className={`layout-day ${visibleCount >= 7 ? 'compact' : ''} ${printing ? 'print-mode' : ''}`} style={{ '--side-w': `${sideWidth}px` } as React.CSSProperties}>
        <div ref={gridRef}>
          {hiddenAbsents.size > 0 && (
            <div className="hidden-cols noprint" data-testid="hidden-columns">
              <span className="muted">Colonnes masquées :</span>
              {plan.columns
                .filter((c) => hiddenAbsents.has(c.id))
                .map((c) => {
                  const name = c.header || 'CPE';
                  return (
                    <button key={c.id} className="show-col-btn" onClick={() => showColumn(c.id)} title={`Afficher la colonne de ${name}`} aria-label={`Afficher la colonne de ${name}`} data-testid="show-column">
                      {name.trim().charAt(0).toUpperCase()}
                    </button>
                  );
                })}
            </div>
          )}
          <Timetable
            plan={plan}
            title={title}
            selectedId={selected}
            uncovered={uncovered}
            absentCols={absentCols}
            hiddenCols={hiddenCols}
            onHideColumn={(id) => setHidden((h) => new Set([...h, id]))}
            emptySel={emptySel ? { col: emptySel.col, rowId: emptySel.row.id } : null}
            onCellClick={onCellClick}
            onCellDoubleClick={(c) => {
              setSelected(c.id);
              setTimeout(() => (document.querySelector('[data-testid=cell-text]') as HTMLTextAreaElement | null)?.focus(), 30);
            }}
            onEmptyClick={(col, row) => {
              setRanges([]);
              setSelected(null);
              setEmptySel({ col, row });
            }}
            onValidate={(id) => apply((p) => E.validateCell(p, id), 'Validé (OK)')}
            ranges={ranges}
            onRangesChange={(r) => {
              setRanges(r);
              if (r.length) {
                setSelected(null);
                setEmptySel(null);
              }
            }}
            onSwapRanges={onSwapRanges}
            onRenameColumn={(col, h) => {
              const replacement = absentCols.get(col) === 'absent(e)';
              apply((p) => E.renameColumn(p, col, h, { replacement }), `Colonne renommée : ${h}${replacement ? ' (remplaçant)' : ''}`);
              if (replacement) app.notify(`« ${h} » remplace la personne absente : ses créneaux sont désormais assurés.`);
            }}
          />
          <Legend />
        </div>
        <div className={`col side noprint ${toolboxOpen ? '' : 'collapsed'}`}>
          <div className="panel">
            <button
              className="toolbox-toggle"
              onClick={() => setToolboxOpen((x) => !x)}
              aria-label={toolboxOpen ? 'Replier la boîte à outils' : 'Déplier la boîte à outils'}
              title={toolboxOpen ? 'Replier la boîte à outils' : 'Déplier la boîte à outils'}
              aria-expanded={toolboxOpen}
              data-testid="toggle-toolbox"
            >
              {toolboxOpen ? '−' : '+'}
            </button>
            {toolboxOpen && (
            <CellEditor
              plan={plan}
              cell={selCell}
              empty={emptySel}
              clipboard={clipboard}
              swapping={!!swapFrom}
              onAction={onAction}
              onClose={() => {
                setSelected(null);
                setEmptySel(null);
              }}
            />
            )}
          </div>
        </div>
      </div>

      {showConstraints && (
        <ConstraintsDialog date={date} weekday={weekday} plan={reference} people={people} initial={constraints} onClose={() => setShowConstraints(false)} onApply={applyConstraints} />
      )}

      {saveDlg && (
        <Dialog
          title="Enregistrer la version"
          onClose={() => setSaveDlg(null)}
          testId="save-dialog"
          footer={
            <>
              <button onClick={() => setSaveDlg(null)}>Annuler</button>
              <button className="primary" onClick={doSave} data-testid="confirm-save">
                Enregistrer
              </button>
            </>
          }
        >
          <div className="col">
            <div>
              Statut : {pendingCount === 0 ? <span className="badge ok">Validé</span> : <span className="badge warn">Brouillon — {pendingCount} case(s) non validée(s)</span>}
            </div>
            {uncovered.size > 0 && <div className="issue warning">{uncovered.size} créneau(x) restent non assurés (personne absente).</div>}
            <label className="col">
              Libellé (facultatif)
              <input value={saveDlg.label} onChange={(e) => setSaveDlg({ label: e.target.value })} placeholder="ex. après retard de 10 h" />
            </label>
          </div>
        </Dialog>
      )}

      {printDlg && (
        <Dialog
          title="Imprimer"
          onClose={() => setPrintDlg(false)}
          footer={
            <>
              <button onClick={() => setPrintDlg(false)}>Annuler</button>
              <button className="primary" onClick={doPrint}>
                Imprimer
              </button>
            </>
          }
        >
          {uncovered.size > 0 && <div className="issue warning">{uncovered.size} créneau(x) restent non assurés : ils apparaîtront en rose sur l’impression.</div>}
          <p className="muted">
            Le planning tient sur une page A4 (portrait ou paysage, choisi automatiquement), avec les couleurs des postes. Les personnes absentes toute la journée ne sont pas imprimées. Si les couleurs n’apparaissent pas, cocher « Graphiques d’arrière-plan » dans la fenêtre
            d’impression.
          </p>
        </Dialog>
      )}
    </div>
  );
}

// ---- ajustement à une page A4 (marges 8 mm) : orientation et échelle calculées sur la mise en page d'impression
const MM = 96 / 25.4;
const PAGES = [
  { size: 'A4 portrait', w: (210 - 16) * MM, h: (297 - 16) * MM },
  { size: 'A4 landscape', w: (297 - 16) * MM, h: (210 - 16) * MM },
];

function fitToPage(host: HTMLElement | null): void {
  const wrap = host?.querySelector<HTMLElement>('.tt-wrap');
  if (!wrap) return;
  const measure = (w: number) => {
    wrap.style.width = `${w}px`;
    return { h: wrap.scrollHeight, w: wrap.scrollWidth };
  };
  let best = { page: PAGES[0], scale: 0 };
  for (const page of PAGES) {
    const m = measure(page.w);
    const scale = Math.min(1, (page.h - 4) / m.h, page.w / m.w);
    if (scale > best.scale + 0.02) best = { page, scale };
  }
  // la grille est élargie à l'échelle réduite pour occuper toute la largeur de la page
  let scale = best.scale;
  for (let i = 0; i < 3 && scale < 1; i++) {
    const m = measure(best.page.w / scale);
    scale = Math.min(scale, (best.page.h - 4) / m.h);
  }
  wrap.style.width = `${best.page.w / scale}px`;
  wrap.style.zoom = String(Math.floor(scale * 1000) / 1000);
  let st = document.getElementById('print-page-style');
  if (!st) {
    st = document.createElement('style');
    st.id = 'print-page-style';
    document.head.appendChild(st);
  }
  st.textContent = `@page { size: ${best.page.size}; margin: 8mm; }`;
  wrap.dataset.printScale = wrap.style.zoom;
  wrap.dataset.printPage = best.page.size;
}

function unfit(host: HTMLElement | null): void {
  const wrap = host?.querySelector<HTMLElement>('.tt-wrap');
  if (wrap) {
    wrap.style.width = '';
    wrap.style.zoom = '';
    delete wrap.dataset.printScale;
    delete wrap.dataset.printPage;
  }
  document.getElementById('print-page-style')?.remove();
}

/** Personnes de la version (figées) complétées par les nouvelles fiches éventuelles. */
function mergePeople(saved: Person[], current: Person[]): Person[] {
  const ids = new Set(saved.map((p) => p.id));
  return [...saved, ...current.filter((p) => !ids.has(p.id))];
}

/** Écran du jour : planning éditable, contraintes, génération, comparaison, validation, sauvegarde, exports. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as E from '../../domain/edit';
import { fmt, fmtRange, longDate, weekdayOf } from '../../domain/time';
import type { DayEvent, DayVersion, Deficit, GridCell, GridRow, Issue, Para, Person, Plan, Solution } from '../../domain/types';
import { blockingIssues, issueKey, validatePlan } from '../../domain/validator';
import { exportFileName } from '../../exports/common';
import { APOURVOIR_COL, rebuildAPourvoir } from '../../solver/assemble';
import { runSolver, type SolveHandle } from '../../solver/client';
import { buildContext } from '../../solver/context';
import { referenceKeys, type GenerateInput, type GenerateResult } from '../../solver/generate';
import { CellEditor, type EditAction } from '../components/CellEditor';
import { Comparator, type ChooseResult } from '../components/Comparator';
import { ConstraintsDialog, describeEvent, type ConstraintsValue } from '../components/ConstraintsDialog';
import { Legend, Timetable } from '../components/Timetable';
import { Dialog, download } from '../components/widgets';
import { go } from '../router';
import { useApp } from '../state';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface Meta {
  profile: Solution['profile'] | null;
  solverStatus: DayVersion['solverStatus'];
  mode: 'normal' | 'extreme';
}

export function DayPage({ date }: { date: string }) {
  const app = useApp();
  const weekday = weekdayOf(date);
  const tpl = weekday ? app.templates[weekday] ?? null : null;
  const reference = tpl?.template.plan ?? null;

  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<DayVersion | null>(null);
  const [people, setPeople] = useState<Person[]>(app.people);
  const [hist, setHist] = useState<E.EditHistory | null>(null);
  const [constraints, setConstraints] = useState<ConstraintsValue>({ text: '', events: [] });
  const [deficits, setDeficits] = useState<Deficit[]>([]);
  const [meta, setMeta] = useState<Meta>({ profile: 'REF', solverStatus: 'reference', mode: 'normal' });
  const [acceptedKeys, setAcceptedKeys] = useState<string[]>([]);
  const [exceptions, setExceptions] = useState<DayVersion['exceptions']>([]);
  const [dirty, setDirty] = useState(false);

  const [showConstraints, setShowConstraints] = useState(false);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [showCompare, setShowCompare] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; level?: number; levels?: number; started: number } | null>(null);
  const handle = useRef<SolveHandle | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [emptySel, setEmptySel] = useState<{ col: string; row: GridRow } | null>(null);
  const [swapFrom, setSwapFrom] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<Para[] | null>(null);
  const [hideAPourvoir, setHideAPourvoir] = useState(!app.rules.showAPourvoir);
  const [saveDlg, setSaveDlg] = useState<{ blocking: Issue[]; motif: string; label: string } | null>(null);
  const [printDlg, setPrintDlg] = useState(false);
  const [sideTab, setSideTab] = useState<'alertes' | 'changements' | 'journal'>('alertes');
  const [changes, setChanges] = useState<Solution['changes']>([]);
  const [lastProtect, setLastProtect] = useState<string[]>([]);

  // ---- chargement
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await app.repo.getDay(app.yearId, date);
        if (!alive) return;
        if (d) {
          const v = d.version;
          setSaved(v);
          setPeople(mergePeople(v.people, app.people));
          setHist(E.historyInit(v.plan));
          setConstraints({ text: v.constraintsText, events: v.events });
          setDeficits(v.deficits);
          setMeta({ profile: v.profile, solverStatus: v.solverStatus, mode: 'normal' });
          setExceptions(v.exceptions);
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

  useEffect(() => () => handle.current?.cancel(), []);

  const plan = hist?.present ?? null;

  // ---- validation en continu
  const refKeys = useMemo(() => {
    if (!reference) return new Set<string>();
    try {
      return referenceKeys({ reference, people, date, settings: app.rules }).keys;
    } catch {
      return new Set<string>();
    }
  }, [reference, people, date, app.rules]);

  const issues: Issue[] = useMemo(() => {
    if (!plan || !reference) return [];
    try {
      const ctx = buildContext({ base: reference, people, date, events: constraints.events, settings: app.rules });
      return validatePlan({ plan, ctx, deficits, mode: meta.mode, referenceKeys: refKeys, acceptedKeys: new Set(acceptedKeys) });
    } catch (e) {
      return [{ ruleId: 'VALIDATION', severity: 'warning', start: 0, end: 0, persons: [], message: `Vérification impossible : ${(e as Error).message}` }];
    }
  }, [plan, reference, people, date, constraints.events, app.rules, deficits, meta.mode, refKeys, acceptedKeys]);

  const flagged = useMemo(() => {
    const s = new Set<string>();
    if (!plan) return s;
    const colOf = new Map(plan.columns.map((c) => [c.personId, c.id]));
    for (const i of issues) {
      if (i.severity === 'info' || i.inReference || i.accepted) continue;
      for (const p of i.persons) {
        const col = colOf.get(p);
        for (const c of plan.cells) if (c.col === col && c.start < Math.max(i.end, i.start + 1) && i.start < c.end) s.add(c.id);
      }
    }
    return s;
  }, [issues, plan]);

  const pendingCount = plan?.cells.filter((c) => c.pending).length ?? 0;

  // ---- édition
  const apply = useCallback(
    (fn: (p: Plan) => Plan, label: string) => {
      setHist((h) => {
        if (!h) return h;
        try {
          const next = fn(h.present);
          setDirty(true);
          return E.historyPush(h, next, label);
        } catch (e) {
          app.notify(e instanceof E.EditError ? e.message : `Édition impossible : ${(e as Error).message}`, 'error');
          return h;
        }
      });
    },
    [app],
  );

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
    const who = plan.columns.find((x) => x.id === c.col)?.header || 'CPE';
    const tag = `${who} ${fmtRange(c.start, c.end)}`;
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
      case 'move': {
        const to = plan.columns.find((x) => x.id === a.toCol)?.header || 'CPE';
        return apply((p) => E.moveCell(p, c.id, a.toCol), `Déplacé ${tag} → ${to}`);
      }
      case 'paste':
        if (clipboard) apply((p) => E.pasteInto(p, c.id, clipboard), `Collé (${tag})`);
        return;
      case 'delete':
        setSelected(null);
        return apply((p) => E.deleteCell(p, c.id), `Vidé ${tag}`);
    }
  };

  const onCellClick = (cell: GridCell) => {
    if (cell.col === APOURVOIR_COL) return;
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

  // ---- génération
  const startGenerate = (v: ConstraintsValue, opts: { protect?: string[] } = {}) => {
    if (!reference || !plan) return;
    setShowConstraints(false);
    setConstraints(v);
    const regen = v.events.find((e) => e.type === 'regenerateFrom');
    const input: GenerateInput = {
      base: regen ? plan : reference,
      reference,
      people,
      date,
      events: v.events,
      settings: app.rules,
      previousDeficits: regen ? deficits : undefined,
      acceptedKeys,
      protect: opts.protect ?? [],
    };
    setLastProtect(opts.protect ?? []);
    const started = Date.now();
    setProgress({ stage: 'Préparation…', started });
    const h = runSolver(input, (stage, level, levels) => setProgress({ stage, level, levels, started }));
    handle.current = h;
    h.promise
      .then((r) => {
        setResult(r);
        setShowCompare(true);
        if (r.blocked) app.notify('Génération bloquée : conflit de saisie à résoudre.', 'error');
      })
      .catch((e: Error) => {
        if ((e as { name?: string }).name !== 'AbortError') app.notify(`${e.message} La dernière version valide est conservée.`, 'error');
        else app.notify('Calcul annulé. La dernière version est conservée.');
      })
      .finally(() => {
        setProgress(null);
        handle.current = null;
      });
  };

  const useReference = () => {
    if (!reference) return;
    setShowConstraints(false);
    setHist((h) => E.historyPush(h ?? E.historyInit(reference), clone(reference), 'Planning habituel conservé'));
    setDeficits([]);
    setChanges([]);
    setMeta({ profile: 'REF', solverStatus: 'reference', mode: 'normal' });
    setDirty(true);
  };

  const onChoose = (c: ChooseResult) => {
    setShowCompare(false);
    if (c.rerun) {
      startGenerate(constraints, { protect: [...lastProtect, ...c.refused] });
      return;
    }
    const s = c.solution;
    const refused = new Set(c.refused);
    const defs = s.deficits.map((d) => (d.suppression ? { ...d, confirmed: !refused.has(d.missionId) } : d));
    const p = rebuildAPourvoir(clone(s.plan), defs);
    setHist((h) => E.historyPush(h ?? E.historyInit(p), p, `Proposition ${s.profile}${s.mode === 'extreme' ? ' (mode extrême)' : ''} retenue`));
    setDeficits(defs);
    setChanges(s.changes);
    setMeta({ profile: s.profile, solverStatus: s.status, mode: s.mode });
    if (s.mode === 'extreme') setExceptions((x) => [...x, ...s.concessions.map((m) => ({ ruleId: 'MODE_EXTREME', message: m, motif: 'Concession confirmée (mode extrême)', start: 0 }))]);
    setSelected(null);
    setSideTab('changements');
    setDirty(true);
    app.notify(`Proposition ${s.profile} appliquée. Cases modifiées à valider (OK).`);
  };

  const resolveConflict = (cellId: string) => {
    apply((p) => E.unlockCell(p, cellId), 'Déverrouillage pour résoudre un conflit');
    setResult((r) => (r ? { ...r, conflicts: r.conflicts.filter((x) => x.cellId !== cellId) } : r));
  };

  // ---- sauvegarde
  const askSave = () => {
    if (!plan) return;
    const blocking = blockingIssues(issues);
    setSaveDlg({ blocking, motif: '', label: '' });
  };

  const doSave = async () => {
    if (!plan || !weekday || !saveDlg) return;
    const ex = [...exceptions, ...saveDlg.blocking.map((i) => ({ ruleId: i.ruleId, message: i.message, motif: saveDlg.motif.trim(), start: i.start }))];
    const status: DayVersion['status'] = pendingCount === 0 ? 'valide' : 'brouillon';
    try {
      const v = await app.repo.saveDayVersion(app.yearId, {
        schemaVersion: 1,
        date,
        yearId: app.yearId,
        weekday,
        templateVersionId: tpl?.versionId ?? null,
        people,
        plan,
        constraintsText: constraints.text,
        events: constraints.events,
        status,
        deficits,
        exceptions: ex,
        solverStatus: meta.solverStatus,
        profile: meta.profile,
        createdAt: new Date().toISOString(),
        parentVersionId: saved?.id ?? null,
        label: saveDlg.label.trim() || (status === 'valide' ? 'Version validée' : 'Brouillon'),
      });
      setSaved(v);
      setExceptions(ex);
      setSaveDlg(null);
      setDirty(false);
      app.notify(status === 'valide' ? 'Version validée enregistrée.' : `Brouillon enregistré (${pendingCount} case(s) non validée(s)).`);
    } catch (e) {
      app.notify(`${(e as Error).message} Vos modifications restent à l’écran.`, 'error');
    }
  };

  // ---- exports
  const doWord = async () => {
    if (!plan) return;
    const { exportWord } = await import('../../exports/word');
    download(exportFileName(date, 'docx'), await exportWord(plan, { date, hideAPourvoir }));
  };
  const doPdf = async () => {
    if (!plan) return;
    const { exportPdf } = await import('../../exports/pdf');
    download(exportFileName(date, 'pdf'), exportPdf(plan, { date, hideAPourvoir }));
  };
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

  const visibleIssues = issues.filter((i) => !i.inReference || i.severity !== 'info');
  const errors = issues.filter((i) => i.severity === 'error' && !i.accepted && !i.inReference).length;
  const warnings = issues.filter((i) => i.severity === 'warning' && !i.accepted && !i.inReference).length;
  const title = longDate(date);

  return (
    <div className={hideAPourvoir ? 'print-hide-apourvoir' : ''}>
      <div className="row noprint" style={{ marginBottom: 8 }}>
        <h1 className="grow" style={{ margin: 0 }}>
          {title}
        </h1>
        {saved ? <span className={`badge ${saved.status === 'valide' ? 'ok' : 'warn'}`}>{saved.status === 'valide' ? 'Validé' : 'Brouillon'}</span> : <span className="badge">Non enregistré</span>}
        {dirty && <span className="badge warn">Modifications non enregistrées</span>}
        {meta.profile && meta.profile !== 'REF' && <span className="badge">Proposition {meta.profile}{meta.mode === 'extreme' ? ' · extrême' : ''}</span>}
      </div>
      <div className="toolbar noprint">
        <button className="primary" onClick={() => setShowConstraints(true)} data-testid="open-constraints">
          Contraintes du jour
        </button>
        <button onClick={() => startGenerate(constraints)} disabled={!!progress} title="Relancer avec les mêmes contraintes">
          Régénérer
        </button>
        <button onClick={() => setShowCompare(true)} disabled={!result} data-testid="reopen-compare">
          Comparer
        </button>
        <span className="sep" />
        <button onClick={() => setHist((h) => (h ? E.undo(h) : h))} disabled={!hist?.past.length} title="Ctrl+Z">
          Annuler
        </button>
        <button onClick={() => setHist((h) => (h ? E.redo(h) : h))} disabled={!hist?.future.length} title="Ctrl+Y">
          Rétablir
        </button>
        <button onClick={() => apply(E.validateAll, 'Tout valider')} disabled={pendingCount === 0} data-testid="validate-all">
          Tout valider{pendingCount ? ` (${pendingCount})` : ''}
        </button>
        <span className="sep" />
        <button className="primary" onClick={askSave} data-testid="save">
          Sauvegarder
        </button>
        <span className="sep" />
        <button onClick={doWord} data-testid="export-word">
          Word
        </button>
        <button onClick={doPdf} data-testid="export-pdf">
          PDF
        </button>
        <button onClick={() => setPrintDlg(true)}>Imprimer</button>
        <label className="row" style={{ gap: 4, fontSize: 12.5 }}>
          <input type="checkbox" checked={hideAPourvoir} onChange={(e) => setHideAPourvoir(e.target.checked)} /> Masquer « À pourvoir »
        </label>
        <span className="spacer" />
        <button className="ghost" onClick={() => (dirty && !confirm('Quitter sans enregistrer ?') ? null : go(''))}>
          ← Accueil
        </button>
      </div>
      {swapFrom && <div className="issue info noprint">Échange : cliquer la case cible (Échap pour annuler).</div>}
      <div className="layout-day">
        <div>
          <Timetable
            plan={plan}
            title={title}
            selectedId={selected}
            flagged={flagged}
            hideAPourvoir={hideAPourvoir}
            onCellClick={onCellClick}
            onCellDoubleClick={(c) => {
              setSelected(c.id);
              setTimeout(() => (document.querySelector('[data-testid=cell-text]') as HTMLTextAreaElement | null)?.focus(), 30);
            }}
            onEmptyClick={(col, row) => {
              if (col === APOURVOIR_COL) return;
              setSelected(null);
              setEmptySel({ col, row });
            }}
            onValidate={(id) => apply((p) => E.validateCell(p, id), 'Validé (OK)')}
          />
          <Legend />
          {hideAPourvoir && deficits.some((d) => d.mandatory) && <div className="issue warning noprint">Attention : la colonne « À pourvoir » est masquée alors que des missions obligatoires restent non couvertes.</div>}
        </div>
        <div className="col side noprint">
          <div className="panel">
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
          </div>
          <div className="panel">
            <div className="tabs">
              {(['alertes', 'changements', 'journal'] as const).map((t) => (
                <a key={t} href={undefined} className={sideTab === t ? 'active' : ''} onClick={() => setSideTab(t)} style={{ cursor: 'pointer' }}>
                  {t === 'alertes' ? `Alertes (${errors}/${warnings})` : t === 'changements' ? `Changements (${changes.length})` : 'Journal'}
                </a>
              ))}
            </div>
            {sideTab === 'alertes' && (
              <div className="issues" data-testid="issues">
                {visibleIssues.length === 0 && <div className="issue info">Aucune anomalie détectée.</div>}
                {visibleIssues.map((i) => (
                  <div key={issueKey(i) + i.message} className={`issue ${i.accepted || i.inReference ? 'info' : i.severity}`}>
                    <strong>{i.ruleId}</strong> {i.end > i.start ? fmtRange(i.start, i.end) : ''} — {i.message}
                    {i.inReference && <em className="muted"> (écart présent dans le modèle, conservé)</em>}
                    {i.accepted && <em className="muted"> (exception validée)</em>}
                    {i.ruleId === 'REPAS_COURT' && !i.accepted && (
                      <button className="small" style={{ marginLeft: 6 }} onClick={() => setAcceptedKeys((k) => [...k, issueKey(i)])}>
                        Arbitrer : accepter
                      </button>
                    )}
                  </div>
                ))}
                {constraints.events.length > 0 && (
                  <div className="issue info">
                    <strong>Contraintes :</strong>
                    <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                      {constraints.events.map((e: DayEvent) => (
                        <li key={e.id}>{describeEvent(e, people)}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {sideTab === 'changements' && (
              <div className="issues">
                {changes.length === 0 && <div className="muted">Aucun changement par rapport au planning habituel.</div>}
                {changes.map((c, k) => (
                  <div key={k} className="issue info">
                    <strong>{people.find((p) => p.id === c.person)?.name ?? c.person}</strong> {fmtRange(c.start, c.end)} : {c.before || '—'} → {c.after || '—'}
                    <div className="muted">{c.reason}</div>
                  </div>
                ))}
              </div>
            )}
            {sideTab === 'journal' && (
              <div className="issues">
                {!hist?.journal.length && <div className="muted">Aucune action.</div>}
                {hist?.journal
                  .slice()
                  .reverse()
                  .map((j, k) => (
                    <div key={k} className="issue">
                      <span className="kbd">{new Date(j.at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' })}</span> {j.action}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {showConstraints && (
        <ConstraintsDialog
          date={date}
          weekday={weekday}
          plan={reference}
          people={people}
          initial={constraints}
          canRegenerate={!!saved || meta.profile !== 'REF'}
          onClose={() => setShowConstraints(false)}
          onUseReference={useReference}
          onGenerate={(v) => startGenerate(v)}
        />
      )}

      {progress && (
        <div className="progress" data-testid="progress">
          <div className="box">
            <div className="spinner" />
            <div>{progress.stage}</div>
            {progress.levels ? (
              <div className="muted">
                Objectif {progress.level}/{progress.levels}
              </div>
            ) : null}
            <Elapsed since={progress.started} limit={app.rules.solverTimeoutTotal} />
            <button style={{ marginTop: 10 }} onClick={() => handle.current?.cancel()}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {showCompare && result && result.blocked && (
        <Dialog title="Conflits à résoudre avant le calcul" onClose={() => setShowCompare(false)} testId="conflicts">
          <div className="col">
            {result.conflicts.map((c, k) => (
              <div key={k} className={`issue ${c.severity}`}>
                {c.message}
                {c.action === 'unlock' && c.cellId && (
                  <button className="small" style={{ marginLeft: 6 }} onClick={() => resolveConflict(c.cellId!)}>
                    Déverrouiller
                  </button>
                )}
              </div>
            ))}
            <div className="row">
              <button className="primary" onClick={() => startGenerate(constraints)}>
                Relancer
              </button>
              <button onClick={() => { setShowCompare(false); setShowConstraints(true); }}>Modifier les contraintes</button>
            </div>
          </div>
        </Dialog>
      )}
      {showCompare && result && !result.blocked && <Comparator result={result} people={people} onClose={() => setShowCompare(false)} onChoose={onChoose} />}

      {saveDlg && (
        <Dialog
          title="Enregistrer la version"
          onClose={() => setSaveDlg(null)}
          testId="save-dialog"
          footer={
            <>
              <button onClick={() => setSaveDlg(null)}>Annuler</button>
              <button className="primary" disabled={saveDlg.blocking.length > 0 && saveDlg.motif.trim().length < 3} onClick={doSave} data-testid="confirm-save">
                Enregistrer
              </button>
            </>
          }
        >
          <div className="col">
            <div>
              Statut : {pendingCount === 0 ? <span className="badge ok">Validé</span> : <span className="badge warn">Brouillon — {pendingCount} case(s) non validée(s)</span>}
            </div>
            <label className="col">
              Libellé (facultatif)
              <input value={saveDlg.label} onChange={(e) => setSaveDlg({ ...saveDlg, label: e.target.value })} placeholder="ex. après retard de 10 h" />
            </label>
            {saveDlg.blocking.length > 0 && (
              <>
                <div className="issue error">
                  {saveDlg.blocking.length} anomalie(s) bloquante(s). L’enregistrement exige une exception explicite avec un motif (sans données personnelles ni motif d’absence).
                </div>
                <div className="issues">
                  {saveDlg.blocking.map((i, k) => (
                    <div key={k} className="issue error">
                      {i.ruleId} — {i.message}
                    </div>
                  ))}
                </div>
                <label className="col">
                  Motif de l’exception
                  <input value={saveDlg.motif} onChange={(e) => setSaveDlg({ ...saveDlg, motif: e.target.value })} data-testid="exception-motif" />
                </label>
              </>
            )}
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
          <label className="row">
            <input type="checkbox" checked={hideAPourvoir} onChange={(e) => setHideAPourvoir(e.target.checked)} /> Masquer la colonne « À pourvoir »
          </label>
          {hideAPourvoir && deficits.some((d) => d.mandatory) && <div className="issue warning">Des missions obligatoires sont non couvertes : elles n’apparaîtront pas sur l’impression.</div>}
          <p className="muted">Format A4, fond blanc ; choisir « Paysage » dans la fenêtre d’impression si le planning compte beaucoup de colonnes.</p>
        </Dialog>
      )}
    </div>
  );
}

function Elapsed({ since, limit }: { since: number; limit: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="muted">
      {Math.round((now - since) / 1000)} s / {limit} s max
    </div>
  );
}

/** Personnes de la version (figées) complétées par les nouvelles fiches éventuelles. */
function mergePeople(saved: Person[], current: Person[]): Person[] {
  const ids = new Set(saved.map((p) => p.id));
  return [...saved, ...current.filter((p) => !ids.has(p.id))];
}

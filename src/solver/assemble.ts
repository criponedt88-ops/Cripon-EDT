/** Reconstruit un planning affichable (grille) à partir d'une affectation. */
import { autoParas, paraText, parseLabel } from '../domain/roles';
import { fmtRange, type Minute } from '../domain/time';
import type { Deficit, GridCell, GridColumn, GridRow, Plan } from '../domain/types';
import { FILLER_CUTS, FILLER_LABEL, fillerPolicy, isTourDesCours } from '../domain/houseRules';
import { isAvailable, type CtxPerson, type DayContext, type Mission } from './context';

export const APOURVOIR_COL = 'col_apourvoir';

export interface AssembleInput {
  ctx: DayContext;
  assignment: [string, string][];
  missions: Mission[];
  unmetMissionIds: Set<string>;
  mandatoryUnmet: Set<string>;
}

export function deficitsFrom(missions: Mission[], unmet: Set<string>, mandatory: Set<string>): Deficit[] {
  const byParent = new Map<string, Deficit>();
  const out: Deficit[] = [];
  for (const m of missions.filter((x) => unmet.has(x.id)).sort((a, b) => a.start - b.start)) {
    const prev = byParent.get(m.parent);
    if (prev && prev.end === m.start && prev.mandatory === mandatory.has(m.id)) {
      prev.end = m.end;
      continue;
    }
    const d: Deficit = {
      missionId: m.id,
      label: m.text.replace(/\n/g, ' '),
      roles: m.roles,
      start: m.start,
      end: m.end,
      mandatory: mandatory.has(m.id),
      ...(mandatory.has(m.id) ? {} : { suppression: true }),
    };
    byParent.set(m.parent, d);
    out.push(d);
  }
  return out;
}

function personHeader(p: CtxPerson, ctx: DayContext): string {
  if (p.replaces) {
    const absent = ctx.persons.find((x) => x.id === p.replaces);
    return `${p.name.toUpperCase()} (remplace ${absent?.name ?? p.replaces})`;
  }
  return p.name.toUpperCase();
}

export function assemblePlan(input: AssembleInput): { plan: Plan; deficits: Deficit[] } {
  const { ctx, assignment, missions } = input;
  const base = ctx.base;
  const mById = new Map(missions.map((m) => [m.id, m]));
  const dayStart = Math.min(...base.rows.map((r) => r.start));
  const dayEnd = Math.max(...base.rows.map((r) => r.end));

  // --- colonnes
  const columns: GridColumn[] = [];
  const colOfPerson = new Map<string, string>();
  for (const col of base.columns) {
    if (col.kind === 'cpe') continue;
    const holders = ctx.persons.filter((p) => p.columnId === col.id && (p.start !== null || p.id === col.personId));
    const present = holders.filter((p) => p.start !== null);
    if (present.length === 0) continue; // absent toute la journée : colonne retirée
    // remplaçant(s) et titulaire partiellement présent
    for (const p of present) {
      const id = p.id === col.personId ? col.id : `col_${p.id}`;
      columns.push({ id, header: p.id === col.personId ? col.header : personHeader(p, ctx), kind: 'aed', personId: p.id });
      colOfPerson.set(p.id, id);
    }
  }
  for (const p of ctx.persons) {
    if (p.extra && p.start !== null) {
      const id = `col_${p.id}`;
      columns.push({ id, header: personHeader(p, ctx), kind: 'extra', personId: p.id });
      colOfPerson.set(p.id, id);
    }
  }
  const cpeCol = base.columns.find((c) => c.kind === 'cpe');
  if (cpeCol) {
    columns.push({ ...cpeCol });
    if (cpeCol.personId) colOfPerson.set(cpeCol.personId, cpeCol.id);
  }

  // --- cases affectées, regroupées par mission d'origine
  const cells: GridCell[] = [];
  type Piece = { pid: string; m: Mission };
  const pieces: Piece[] = assignment.map(([pid, mid]) => ({ pid, m: mById.get(mid)! })).filter((x) => x.m);
  pieces.sort((a, b) => (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : a.m.start - b.m.start));
  const merged: { pid: string; parent: string; start: Minute; end: Minute; ms: Mission[] }[] = [];
  for (const pc of pieces) {
    const last = merged[merged.length - 1];
    if (last && last.pid === pc.pid && last.parent === pc.m.parent && last.end === pc.m.start) {
      last.end = pc.m.end;
      last.ms.push(pc.m);
    } else merged.push({ pid: pc.pid, parent: pc.m.parent, start: pc.m.start, end: pc.m.end, ms: [pc.m] });
  }
  const baseCell = new Map(base.cells.map((c) => [c.id, c]));
  const allSegments = new Map<string, Mission[]>();
  for (const m of missions) {
    const arr = allSegments.get(m.parent) ?? [];
    arr.push(m);
    allSegments.set(m.parent, arr);
  }
  for (const g of merged) {
    const col = colOfPerson.get(g.pid);
    if (!col) continue;
    const m0 = g.ms[0];
    const src = m0.cellId ? baseCell.get(m0.cellId) : undefined;
    const whole = (allSegments.get(g.parent) ?? []).every((s) => g.ms.includes(s));
    const sameHolder = m0.refHolder === g.pid;
    let start = g.start;
    let end = g.end;
    let paras = src ? structuredClone(src.paras) : structuredClone(m0.paras);
    if (src && whole && sameHolder) {
      // restitue l'emprise exacte de la case du modèle (heures annotées comprises)
      start = src.start;
      end = src.end;
    } else if (src && !sameHolder) {
      // case reprise : on garde le texte de mission (sans notes informatives)
      paras = structuredClone(m0.paras);
    }
    const changed = !sameHolder || !whole;
    cells.push({
      id: `${col}_${start}`,
      col,
      start,
      end,
      paras,
      origin: m0.fixedReason === 'past' ? 'past' : changed ? 'solver' : 'reference',
      missionIds: g.ms.map((m) => m.id),
      ...(src?.locked && sameHolder && whole ? { locked: true } : {}),
      ...(changed && m0.fixedReason !== 'past' ? { pending: true } : {}),
    });
  }

  // case de la CPE : notes informatives conservées (principale adjointe…)
  const cpeAbsent = !!cpeCol && ctx.persons.some((p) => p.kind === 'cpe' && p.start === null);
  if (cpeCol && !cpeAbsent) {
    for (const c of base.cells.filter((x) => x.col === cpeCol.id)) {
      const t = paraText(c.paras);
      if (/principale adjointe/i.test(t) && !cells.some((x) => x.col === cpeCol.id && x.start < c.end && c.start < x.end)) {
        const notes = c.paras.filter((p) => /principale adjointe/i.test(p.runs.map((r) => r.text).join('')));
        cells.push({ id: `${cpeCol.id}_${c.start}_note`, col: cpeCol.id, start: c.start, end: c.end, paras: notes, origin: 'reference' });
      } else if (/principale adjointe/i.test(t)) {
        const target = cells.find((x) => x.col === cpeCol.id && x.start === c.start);
        if (target && !paraText(target.paras).includes('Principale')) {
          target.paras = [...target.paras.map((p) => {
            const runs = p.runs.map((r) => ({ ...r }));
            if (runs.length && !/^cpe/i.test(runs[0].text)) runs[0].text = 'CPE : ' + runs[0].text;
            return { runs };
          }), ...c.paras.filter((p) => /principale adjointe/i.test(p.runs.map((r) => r.text).join('')))];
        }
      }
    }
    // préfixe « CPE : » sur les missions de la colonne CPE
    for (const c of cells.filter((x) => x.col === cpeCol.id)) {
      const first = c.paras[0]?.runs[0];
      if (first && !/^\s*(cpe|principale)/i.test(first.text)) first.text = 'CPE : ' + first.text;
    }
  }

  // --- hors service (sombre) et temps libre
  // consignes : ni aide bureau ni gestion 11h05-11h45 et 12h05-12h10, rien le midi,
  // aide bureau pour toute personne sans poste de 11h45 à 12h05
  const fillerAt = (t0: Minute, t1: Minute): string | null => {
    const over = cells.filter((c) => !c.dark && c.start < t1 && t0 < c.end).map((c) => ({ c, roles: parseLabel(paraText(c.paras)).roles }));
    const cours = over.filter((x) => x.c.start <= t0 && x.c.end >= t1 && isTourDesCours(x.roles));
    const pol = fillerPolicy(t0, t1, {
      aide: over.filter((x) => x.roles.includes('AIDE_BUREAU')).length,
      gestion: over.filter((x) => x.roles.includes('GESTION')).length,
      cours: new Set(cours.map((x) => x.c.col)).size,
      toilettes: cours.filter((x) => x.roles.includes('TOILETTES')).length,
    });
    return pol ? FILLER_LABEL[pol] : null;
  };
  const B = [...new Set([...ctx.boundaries, ...FILLER_CUTS, dayStart, dayEnd, ...cells.flatMap((c) => [c.start, c.end])])].filter((b) => b >= dayStart && b <= dayEnd).sort((a, b) => a - b);
  for (const p of ctx.persons) {
    const col = colOfPerson.get(p.id);
    if (!col || p.start === null) continue;
    if (p.kind === 'cpe') continue;
    const own = cells.filter((c) => c.col === col);
    let darkStart: Minute | null = null;
    let freeStart: Minute | null = null;
    const flushDark = (t: Minute) => {
      if (darkStart !== null && t > darkStart) cells.push({ id: `${col}_${darkStart}_hs`, col, start: darkStart, end: t, paras: [], dark: true, origin: 'solver' });
      darkStart = null;
    };
    const flushFree = (t: Minute) => {
      if (freeStart !== null && t > freeStart && ctx.settings.fillFreeTime && t - freeStart >= 5 && freeStart >= dayStart + 10) {
        const f0: Minute = freeStart;
        const cuts = [f0, ...[...new Set([...FILLER_CUTS, ...cells.flatMap((c) => [c.start, c.end])])].filter((x) => x > f0 && x < t).sort((a, b) => a - b), t];
        let seg: { s: Minute; e: Minute; label: string } | null = null;
        const push = () => {
          if (seg && seg.e - seg.s >= 5) cells.push({ id: `${col}_${seg.s}_libre`, col, start: seg.s, end: seg.e, paras: autoParas(seg.label), origin: 'filler', pending: true, reason: /cours/i.test(seg.label) ? 'Temps libre : complète les deux tours des cours' : 'Temps libre : aide bureau / gestion des entrées-sorties' });
          seg = null;
        };
        for (let k = 0; k < cuts.length - 1; k++) {
          const label = fillerAt(cuts[k], cuts[k + 1]);
          if (label && seg && seg.label === label && seg.e === cuts[k]) seg.e = cuts[k + 1];
          else {
            push();
            if (label) seg = { s: cuts[k], e: cuts[k + 1], label };
          }
        }
        push();
      }
      freeStart = null;
    };
    for (let i = 0; i < B.length - 1; i++) {
      const t0 = B[i];
      const t1 = B[i + 1];
      const occupied = own.some((c) => c.start < t1 && t0 < c.end);
      const avail = isAvailable(p, t0, t1);
      if (!avail && !occupied) {
        flushFree(t0);
        if (darkStart === null) darkStart = t0;
      } else {
        flushDark(t0);
        if (avail && !occupied) {
          if (freeStart === null) freeStart = t0;
        } else flushFree(t0);
      }
    }
    flushDark(B[B.length - 1]);
    flushFree(B[B.length - 1]);
  }
  // CPE absente : colonne grisée
  const cpeP = ctx.persons.find((p) => p.kind === 'cpe');
  if (cpeCol && cpeP && cpeP.start === null) {
    cells.push({ id: `${cpeCol.id}_absente`, col: cpeCol.id, start: dayStart, end: dayEnd, paras: [{ runs: [{ text: 'CPE absente' }] }], dark: true, origin: 'solver' });
  }

  // --- déficits et colonne « À pourvoir »
  const deficits = deficitsFrom(missions, input.unmetMissionIds, input.mandatoryUnmet);
  const plan0: Plan = { title: base.title, weekday: base.weekday, columns, rows: base.rows, cells, notes: [...base.notes] };
  const withAp = ctx.settings.showAPourvoir ? rebuildAPourvoir(plan0, deficits) : plan0;
  withAp.rows = buildRows(base.rows, withAp.cells);
  return { plan: withAp, deficits };
}

/** (Re)construit la colonne « À pourvoir » à partir des déficits visibles. */
export function rebuildAPourvoir(plan: Plan, deficits: Deficit[]): Plan {
  const visible = deficits.filter((d) => !(d.suppression && d.confirmed));
  const columns = plan.columns.filter((c) => c.id !== APOURVOIR_COL);
  const cells = plan.cells.filter((c) => c.col !== APOURVOIR_COL);
  if (visible.length) {
    columns.push({ id: APOURVOIR_COL, header: 'À POURVOIR', kind: 'extra', personId: null });
    const pts = [...new Set(visible.flatMap((d) => [d.start, d.end]))].sort((a, b) => a - b);
    let cur: { start: Minute; end: Minute; labels: string[] } | null = null;
    const flush = () => {
      if (cur && cur.labels.length) cells.push({ id: `${APOURVOIR_COL}_${cur.start}`, col: APOURVOIR_COL, start: cur.start, end: cur.end, paras: cur.labels.map((l) => ({ runs: [{ text: l }] })), origin: 'solver' });
    };
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = pts[i];
      const t1 = pts[i + 1];
      const labels = visible.filter((d) => d.start <= t0 && d.end >= t1).map((d) => `${d.mandatory ? '⚠ ' : '○ '}${d.label}${d.mandatory ? '' : ' (secondaire)'}`);
      if (cur && cur.end === t0 && cur.labels.join('|') === labels.join('|')) cur.end = t1;
      else {
        flush();
        cur = { start: t0, end: t1, labels };
      }
    }
    flush();
  }
  return { ...plan, columns, cells, rows: buildRows(plan.rows, cells) };
}

/** Lignes horaires : celles du modèle, subdivisées aux nouvelles bornes (ex. 8h17). */
export function buildRows(baseRows: GridRow[], cells: GridCell[]): GridRow[] {
  const cuts = new Set<Minute>();
  for (const c of cells) {
    cuts.add(c.start);
    cuts.add(c.end);
  }
  const rows: GridRow[] = [];
  for (const r of baseRows) {
    const inner = [...cuts].filter((t) => t > r.start && t < r.end).sort((a, b) => a - b);
    if (!inner.length) {
      rows.push({ ...r });
      continue;
    }
    const pts = [r.start, ...inner, r.end];
    for (let i = 0; i < pts.length - 1; i++) {
      rows.push({ id: `${r.id}_${pts[i]}`, label: fmtRange(pts[i], pts[i + 1]), start: pts[i], end: pts[i + 1], note: `Subdivision de ${r.label}` });
    }
  }
  return rows;
}

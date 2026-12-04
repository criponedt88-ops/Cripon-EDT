import { norm, slug } from '../domain/text';
import { applyHouseRules } from '../domain/houseRules';
import { parseRange, WEEKDAYS, type Minute, type Weekday, fmtRange } from '../domain/time';
import { paraText, parseLabel } from '../domain/roles';
import {
  SCHEMA_VERSION,
  type DayHours,
  type DayTemplate,
  type GridCell,
  type GridColumn,
  type GridRow,
  type Para,
  type Person,
  type TemplateIssue,
} from '../domain/types';
import type { RawDocument } from './docxParser';

export interface ImportResult {
  template: DayTemplate;
  /** Personnes détectées (existantes réutilisées ou nouvelles) */
  people: Person[];
  /** Horaires déduits pour ce jour, par personne */
  hours: Record<string, DayHours | null>;
}

const DARK_FILLS = new Set(['000000', '262626', '0D0D0D', '1A1A1A', '404040', '3F3F3F', '595959', '7F7F7F']);

export function isDarkFill(fill: string | null | undefined): boolean {
  if (!fill) return false;
  const f = fill.toUpperCase();
  if (DARK_FILLS.has(f)) return true;
  if (!/^[0-9A-F]{6}$/.test(f)) return false;
  const r = parseInt(f.slice(0, 2), 16);
  const g = parseInt(f.slice(2, 4), 16);
  const b = parseInt(f.slice(4, 6), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 70;
}

export function detectWeekday(texts: string[]): Weekday | null {
  for (const t of texts) {
    // « vendredi_1.docx », « EDT-MARDI », « Lundi 12 » : séparateurs et chiffres neutralisés
    const n = norm(t).replace(/[^a-z]+/g, ' ');
    for (const wd of WEEKDAYS) if (new RegExp(`(^| )${wd}( |$)`).test(n)) return wd;
  }
  return null;
}

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/(^|[\s\-'/])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase())
    .trim();
}

function emptyPara(paras: Para[]): boolean {
  return paraText(paras).trim() === '';
}

/** Cherche une personne par nom ou alias exact (après normalisation). Jamais de préfixe. */
export function findPerson(people: Person[], name: string): Person | undefined {
  const n = norm(name);
  return people.find((p) => norm(p.name) === n || p.aliases.some((a) => norm(a) === n));
}

export function normalizeDocument(raw: RawDocument, fileName: string | null, existingPeople: Person[]): ImportResult {
  const issues: TemplateIssue[] = [];
  const weekday = detectWeekday([...raw.before, fileName ?? '']);
  if (!weekday) throw new Error('Jour de la semaine introuvable (titre ou nom de fichier).');
  const title = raw.before.find((t) => norm(t).includes(weekday))?.trim() ?? weekday.toUpperCase();

  // 1. Grille dépliée : matrice [ligne][colonne de grille] -> cellule d'origine
  const nCols = Math.max(raw.gridCols.length, ...raw.rows.map((r) => r.cells.reduce((s, c) => s + c.gridSpan, 0)));
  type Slot = { rowIdx: number; cell: (typeof raw.rows)[number]['cells'][number]; originRow: number; originCol: number } | null;
  const matrix: Slot[][] = raw.rows.map(() => new Array<Slot>(nCols).fill(null));
  raw.rows.forEach((row, ri) => {
    let gc = 0;
    for (const cell of row.cells) {
      for (let k = 0; k < cell.gridSpan && gc + k < nCols; k++) {
        let originRow = ri;
        if (cell.vMerge === 'continue' && ri > 0) {
          const above = matrix[ri - 1][gc + k];
          if (above) originRow = above.originRow;
        }
        matrix[ri][gc + k] = { rowIdx: ri, cell, originRow, originCol: gc };
      }
      gc += cell.gridSpan;
    }
  });

  // 2. En-têtes de colonnes
  const headerRow = 0;
  const columns: GridColumn[] = [];
  const people: Person[] = [];
  const colOfGrid: (string | null)[] = new Array(nCols).fill(null);
  const usedIds = new Set<string>();
  for (let gc = 1; gc < nCols; gc++) {
    const slot = matrix[headerRow][gc];
    if (!slot || slot.originCol !== gc) continue;
    const header = paraText(slot.cell.paras).trim();
    const isLast = gc + slot.cell.gridSpan >= nCols;
    let col: GridColumn;
    if (!header && isLast) {
      col = { id: 'col_cpe', header: '', kind: 'cpe', personId: null };
      let cpe = existingPeople.find((p) => p.kind === 'cpe') ?? people.find((p) => p.kind === 'cpe');
      if (!cpe) {
        cpe = { id: 'cpe', name: 'CPE', aliases: ['cpe', 'la cpe'], kind: 'cpe', active: true, hours: {} };
      }
      if (!people.includes(cpe)) people.push(cpe);
      col.personId = cpe.id;
    } else {
      const names = header.split('/').map((s) => s.trim()).filter(Boolean);
      const ids: string[] = [];
      for (const nm of names) {
        let p = findPerson(existingPeople, nm) ?? findPerson(people, nm);
        if (!p) {
          let id = slug(nm) || `aed${gc}`;
          while (usedIds.has(id) || existingPeople.some((e) => e.id === id)) id += '_';
          p = { id, name: titleCase(nm), aliases: [], kind: 'aed', active: true, hours: {} };
        }
        usedIds.add(p.id);
        if (!people.includes(p)) people.push(p);
        ids.push(p.id);
      }
      col = {
        id: `col_${ids.join('_') || gc}`,
        header,
        kind: 'aed',
        personId: ids[0] ?? null,
        ...(ids.length > 1 ? { candidates: ids } : {}),
      };
      if (!header) issues.push({ level: 'warning', message: `Colonne ${gc + 1} sans en-tête.` });
    }
    columns.push(col);
    colOfGrid[gc] = col.id;
  }

  // 3. Lignes horaires
  const rows: GridRow[] = [];
  const rowMap: number[] = []; // index ligne Word -> index GridRow
  type Pending = { ri: number; label: string; range: [Minute, Minute] | null; groupOrigin: number };
  const pend: Pending[] = [];
  for (let ri = 1; ri < raw.rows.length; ri++) {
    const slot = matrix[ri][0];
    if (!slot) continue;
    const origin = slot.originRow;
    const originSlot = matrix[origin][0];
    const label = originSlot ? paraText(originSlot.cell.paras).trim() : '';
    const range = parseRange(label);
    pend.push({ ri, label, range, groupOrigin: origin });
  }
  // regroupe les lignes partageant une même cellule horaire
  const groups = new Map<number, Pending[]>();
  for (const p of pend) {
    const g = groups.get(p.groupOrigin) ?? [];
    g.push(p);
    groups.set(p.groupOrigin, g);
  }
  for (const [origin, g] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const range = g[0].range;
    if (!range) {
      issues.push({ level: 'error', message: `Horaire illisible : « ${g[0].label} » (ligne ${origin + 1}).` });
      continue;
    }
    if (g.length === 1) {
      rows.push({ id: `r${rows.length}`, label: g[0].label, start: range[0], end: range[1] });
      rowMap[g[0].ri] = rows.length - 1;
      continue;
    }
    // Sous-lignes sans heure : transition proposée
    const [s, e] = range;
    const firstRowTexts = columns.map((_c, ci) => {
      const gc = colOfGrid.indexOf(columns[ci].id);
      const sl = matrix[g[0].ri][gc];
      return sl && sl.originRow === g[0].ri ? norm(paraText(sl.cell.paras)) : '';
    });
    const hasFermeture = firstRowTexts.some((t) => t.includes('fermeture'));
    const n = g.length;
    const cuts: Minute[] = [];
    for (let k = 1; k < n; k++) {
      if (k === 1 && hasFermeture) cuts.push(s + 5);
      else cuts.push(Math.round((s + ((e - s) * k) / n) / 5) * 5);
    }
    const bounds = [s, ...cuts, e];
    const groupId = `g${origin}`;
    g.forEach((p, k) => {
      rows.push({
        id: `r${rows.length}`,
        label: g[0].label,
        start: bounds[k],
        end: bounds[k + 1],
        labelGroup: groupId,
        proposed: k < n - 1 || k > 0,
      });
      rowMap[p.ri] = rows.length - 1;
    });
    issues.push({
      level: 'warning',
      message: `Ligne « ${g[0].label} » subdivisée sans heure : transition proposée à ${fmtRange(bounds[1], bounds[1]).split('-')[0]} (à confirmer).`,
      rowId: rows[rows.length - n].id,
    });
  }
  // chevauchements d'affichage : fin effective = début suivant
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i];
    const nx = rows[i + 1];
    if (r.end > nx.start && r.start < nx.start) {
      issues.push({
        level: 'info',
        message: `Chevauchement d'affichage « ${r.label} » / « ${nx.label} » : une seule période, fin effective ${fmtRange(r.start, nx.start)}.`,
        rowId: r.id,
      });
      r.end = nx.start;
      r.note = `Libellé d'origine conservé ; plage effective ${fmtRange(r.start, nx.start)}`;
    } else if (r.end < nx.start) {
      issues.push({ level: 'warning', message: `Trou horaire entre ${r.label} et ${nx.label}.`, rowId: r.id });
    } else if (r.end > nx.end) {
      issues.push({ level: 'error', message: `Lignes horaires incohérentes : ${r.label} puis ${nx.label}.`, rowId: r.id });
    }
  }

  // 4. Cellules
  const cells: GridCell[] = [];
  const infoNotes: string[] = [];
  for (let gc = 1; gc < nCols; gc++) {
    const colId = colOfGrid[gc];
    if (!colId) continue;
    let ri = 1;
    while (ri < raw.rows.length) {
      const slot = matrix[ri][gc];
      if (!slot || slot.originCol !== gc || rowMap[ri] === undefined) {
        ri++;
        continue;
      }
      // étend sur les lignes en continuation
      let last = ri;
      while (last + 1 < raw.rows.length) {
        const nx = matrix[last + 1][gc];
        if (nx && nx.originRow === slot.originRow && nx.cell.vMerge === 'continue') last++;
        else break;
      }
      const startRow = rows[rowMap[ri]];
      const endRow = rows[rowMap[last] ?? rowMap[ri]];
      const origin = matrix[slot.originRow][gc]!;
      const paras = origin.cell.paras.filter((p) => p.runs.some((r) => r.text.trim() !== ''));
      const dark = isDarkFill(origin.cell.fill) || isDarkFill(slot.cell.fill);
      const fillsYellow = origin.cell.fill === 'FFFF00';
      if (!emptyPara(paras) || dark) {
        // texte des repas : surlignage de cellule jaune -> surlignage de mot
        const fixed = fillsYellow
          ? paras.map((p) => ({ runs: p.runs.map((r) => (r.highlight ? r : { ...r, highlight: r.text.trim() ? ('yellow' as const) : null })) }))
          : paras;
        cells.push({
          id: `${colId}_${startRow.start}`,
          col: colId,
          start: startRow.start,
          end: endRow.end,
          paras: fixed,
          ...(dark ? { dark: true } : {}),
          origin: 'reference',
        });
        for (const p of paras) {
          const t = p.runs.map((r) => r.text).join('').trim();
          if (/^principale adjointe/i.test(norm(t))) infoNotes.push(`${fmtRange(startRow.start, endRow.end)} — ${t}`);
        }
      }
      ri = last + 1;
    }
  }

  const plan = { title, weekday, columns, rows, cells, notes: [...raw.after] };

  // 5. Horaires déduits
  const hours: Record<string, DayHours | null> = {};
  for (const col of columns) {
    if (!col.personId) continue;
    const ids = col.candidates ?? [col.personId];
    const h = inferHours(cells.filter((c) => c.col === col.id), col.kind === 'cpe');
    for (const id of ids) hours[id] = h;
  }

  // 6. Contrôles
  for (const c of cells) {
    if (c.dark) continue;
    const parsed = parseLabel(paraText(c.paras));
    if (parsed.unknown && !/^principale adjointe/.test(norm(paraText(c.paras)))) {
      issues.push({ level: 'warning', message: `Texte non reconnu : « ${paraText(c.paras)} » (${fmtRange(c.start, c.end)}) — mission personnalisée, rôle à préciser.`, cellId: c.id });
    }
  }
  // 7. Consignes de l'établissement (tours des cours, portillon puis bus à 16h)
  const house = applyHouseRules(plan);
  for (const ch of house.changes) issues.push({ level: 'info', message: ch });
  const template: DayTemplate = {
    schemaVersion: SCHEMA_VERSION,
    weekday,
    plan: house.plan,
    infoNotes,
    source: { fileName, importedAt: new Date().toISOString() },
    issues,
  };
  return { template, people, hours };
}

/**
 * Horaires d'une colonne : première/dernière case non sombre, heures annotées
 * (« 9h45 : prise des infos », « Aide bureau 16h20 », « Portail 17h15 »).
 */
export function inferHours(cells: GridCell[], isCpe: boolean): DayHours | null {
  const live = cells.filter((c) => !c.dark).sort((a, b) => a.start - b.start);
  if (live.length === 0) return null;
  const first = live[0];
  const last = live[live.length - 1];
  let start = first.start;
  const ft = paraText(first.paras);
  const fp = parseLabel(ft);
  if (fp.times.length && /^\s*\d/.test(ft) && fp.times[0] > first.start && fp.times[0] < first.end) start = fp.times[0];
  let end = last.end;
  let missionEnd: Minute | undefined;
  const lp = parseLabel(paraText(last.paras));
  const annotated = lp.times.filter((t) => t > last.start && t < last.end);
  if (annotated.length) {
    const t = annotated[annotated.length - 1];
    const darkAfter = cells.some((c) => c.dark && c.start >= last.end);
    if (darkAfter) end = t;
    else missionEnd = t;
  }
  if (isCpe) {
    // horaires CPE non déductibles du modèle : valeur prudente à vérifier
    start = Math.min(start, 7 * 60 + 30);
  }
  return missionEnd !== undefined ? { start, end, missionEnd } : { start, end };
}

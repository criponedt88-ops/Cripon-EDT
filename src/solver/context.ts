/**
 * Contexte de calcul : normalise le planning de base (modèle ou version courante),
 * applique les événements, déduit missions, liens, repas et disponibilités.
 * Fonctions pures, sans DOM ni Firebase.
 */
import { paraText, parseLabel, ROLES, type RoleCode, autoParas } from '../domain/roles';
import { norm } from '../domain/text';
import { fmt, fmtRange, overlaps, type Minute, type Weekday } from '../domain/time';
import type { DayEvent, Deficit, GridCell, Para, Person, Plan, RuleSettings } from '../domain/types';
import { inferHours } from '../import/normalizer';
import { AED_MEAL, AIDE_BUREAU_WINDOW, MIDI, MIN_COURS, NO_FILLER, isTourDesCours, within } from '../domain/houseRules';

export type MissionCategory = 'mandatory' | 'secondary' | 'personal' | 'custom';

export interface Mission {
  id: string;
  /** Mission d'origine (pour les segments) */
  parent: string;
  start: Minute;
  end: Minute;
  paras: Para[];
  text: string;
  roles: RoleCode[];
  category: MissionCategory;
  indivisible: boolean;
  /** Repas inclus (repas personnel ou repas combiné réfectoire) */
  meal: boolean;
  /** Prise des informations */
  info: boolean;
  /** Titulaire dans le planning de base (null = nouvelle demande / à pourvoir) */
  refHolder: string | null;
  cpeOnly: boolean;
  aedOnly: boolean;
  morningBureau: boolean;
  /** Titulaire imposé (verrou, contrainte, passé figé) */
  fixedHolder?: string;
  fixedReason?: 'lock' | 'force' | 'past';
  /** Cellule source */
  cellId: string | null;
  /** Mission créée par une règle ou une contrainte (absente du modèle) */
  added?: boolean;
  /** Classée secondaire par règle de surplus */
  surplusReason?: string;
}

export interface CtxPerson {
  id: string;
  name: string;
  kind: 'aed' | 'cpe';
  /** null = absent toute la journée */
  start: Minute | null;
  end: Minute | null;
  blocks: [Minute, Minute][];
  columnId: string | null;
  /** Remplace un absent (hérite de son modèle) */
  replaces?: string;
  extra?: boolean;
  mealMovable: boolean;
  forbidden: RoleCode[];
}

export interface Link {
  a: string;
  b: string;
  kind: 'couloirB' | 'couloirA' | 'rangInf' | 'midi' | 'fermeture' | 'bureauPerm';
}

export interface InputConflict {
  severity: 'error' | 'warning';
  message: string;
  cellId?: string;
  eventId?: string;
  /** Action de résolution proposée */
  action?: 'unlock' | 'remove-event' | 'confirm';
}

export interface DayContext {
  weekday: Weekday;
  date: string;
  base: Plan;
  persons: CtxPerson[];
  missions: Mission[];
  links: Link[];
  boundaries: Minute[];
  settings: RuleSettings;
  cpeId: string | null;
  regenerateFrom: Minute | null;
  conflicts: InputConflict[];
  /** Événements interprétés appliqués */
  events: DayEvent[];
  /** Nombre d'événements effectifs (sinon : restitution exacte du modèle) */
  effectiveEvents: number;
}

export interface ContextInput {
  base: Plan;
  people: Person[];
  date: string;
  events: DayEvent[];
  settings: RuleSettings;
  /** Déficits de la version précédente, réinjectés comme demandes */
  previousDeficits?: Deficit[];
  /** Missions secondaires protégées (suppression refusée) : traitées comme obligatoires */
  protect?: string[];
}

const DIVISIBLE: RoleCode[] = ['COUR', 'COUR1', 'COUR2', 'COUR_VS', 'TOILETTES', 'AIDE_BUREAU', 'GESTION', 'ORGANISATION', 'ACCUEIL'];

function isPrincipaleNote(t: string): boolean {
  return /^principale adjointe/.test(norm(t));
}

/** Texte d'une case sans les notes informatives (« Principale adjointe : … », « CPE : ») */
export function missionParas(cell: GridCell): Para[] {
  return cell.paras
    .filter((p) => !isPrincipaleNote(p.runs.map((r) => r.text).join('')))
    .map((p) => {
      const runs = p.runs.map((r) => ({ ...r }));
      // retire le préfixe « CPE : »
      if (runs.length && /^\s*cpe\s*:\s*/i.test(runs[0].text)) runs[0].text = runs[0].text.replace(/^\s*cpe\s*:\s*/i, '');
      return { runs: runs.filter((r) => r.text !== '') };
    })
    .filter((p) => p.runs.length > 0);
}

/** Plage effective d'une case, d'après les heures annotées. */
export function effectiveInterval(cell: GridCell, text: string): [Minute, Minute] {
  const parsed = parseLabel(text);
  const inside = parsed.times.filter((t) => t > cell.start && t < cell.end);
  if (!inside.length) return [cell.start, cell.end];
  if (/^\s*\d/.test(text)) return [inside[0], cell.end];
  return [cell.start, inside[inside.length - 1]];
}

function columnPerson(plan: Plan, colId: string): string | null {
  return plan.columns.find((c) => c.id === colId)?.personId ?? null;
}

export function buildContext(input: ContextInput): DayContext {
  const { base, people, date, events, settings } = input;
  const weekday = base.weekday;
  const conflicts: InputConflict[] = [];
  const cpe = people.find((p) => p.kind === 'cpe' && p.active) ?? null;
  const cpeId = cpe?.id ?? base.columns.find((c) => c.kind === 'cpe')?.personId ?? null;

  // --- 1. Identités (colonne commune du mercredi)
  const plan: Plan = structuredClone(base);
  for (const ev of events) {
    if (ev.type !== 'identity') continue;
    const col = plan.columns.find((c) => c.candidates?.includes(ev.person));
    if (col) col.personId = ev.person;
    else conflicts.push({ severity: 'warning', message: `Identité « ${ev.person} » sans colonne commune ce jour.`, eventId: ev.id });
  }

  // --- 2. Personnes présentes
  const personById = new Map(people.map((p) => [p.id, p]));
  const persons: CtxPerson[] = [];
  for (const col of plan.columns) {
    if (!col.personId) continue;
    const p = personById.get(col.personId);
    const kind = col.kind === 'cpe' ? 'cpe' : 'aed';
    const hours = p?.hours[weekday] ?? inferHours(plan.cells.filter((c) => c.col === col.id), kind === 'cpe');
    persons.push({
      id: col.personId,
      name: p?.name ?? col.header,
      kind,
      start: hours ? hours.start : null,
      end: hours ? hours.end : null,
      blocks: [],
      columnId: col.id,
      mealMovable: false,
      forbidden: [...(p?.restrictions?.noRoles ?? [])],
    });
  }
  const find = (id: string) => persons.find((p) => p.id === id);
  const absentIds = new Set<string>();
  let regenerateFrom: Minute | null = null;
  let effectiveEvents = 0;

  for (const ev of events) {
    switch (ev.type) {
      case 'absence': {
        const p = find(ev.person);
        if (!p) {
          conflicts.push({ severity: 'warning', message: `Absence de ${ev.person} : personne non prévue ce jour.`, eventId: ev.id });
          break;
        }
        effectiveEvents++;
        if (ev.allDay) {
          p.start = null;
          p.end = null;
          absentIds.add(p.id);
        } else p.blocks.push([ev.start, ev.end]);
        break;
      }
      case 'unavailable': {
        const p = find(ev.person);
        if (!p) break;
        effectiveEvents++;
        p.blocks.push([ev.start, ev.end]);
        break;
      }
      case 'arrival': {
        const p = find(ev.person);
        if (!p || p.start === null) break;
        effectiveEvents++;
        if (p.end !== null && ev.at >= p.end) conflicts.push({ severity: 'error', message: `${p.name} arrive à ${fmt(ev.at)}, après sa fin de service.`, eventId: ev.id });
        p.start = Math.max(p.start, ev.at);
        break;
      }
      case 'departure': {
        const p = find(ev.person);
        if (!p || p.end === null) break;
        effectiveEvents++;
        p.end = Math.min(p.end, ev.at);
        break;
      }
      case 'cpeAbsent': {
        effectiveEvents++;
        const p = persons.find((x) => x.kind === 'cpe');
        if (p) {
          p.start = null;
          p.end = null;
          absentIds.add(p.id);
        }
        break;
      }
      case 'mealMove': {
        const p = find(ev.person);
        if (p) {
          p.mealMovable = true;
          effectiveEvents++;
        }
        break;
      }
      case 'forbidRole': {
        const p = find(ev.person);
        if (p) {
          p.forbidden.push(ev.role);
          effectiveEvents++;
        }
        break;
      }
      case 'regenerateFrom':
        regenerateFrom = ev.at;
        break;
      default:
        break;
    }
  }

  // Remplaçants et ajouts
  for (const ev of events) {
    if (ev.type === 'replacement') {
      const absent = find(ev.for);
      if (!absent) {
        conflicts.push({ severity: 'error', message: `Remplacement : ${ev.for} n'est pas prévu ce jour.`, eventId: ev.id });
        continue;
      }
      effectiveEvents++;
      const known = ev.personId ? personById.get(ev.personId) : undefined;
      const absentPerson = personById.get(absent.id);
      const absentHours = absentPerson?.hours[weekday];
      const start = ev.start ?? absentHours?.start ?? absent.start ?? 0;
      const end = ev.end ?? absentHours?.end ?? absent.end ?? 24 * 60;
      if (!absentIds.has(absent.id)) {
        // remplacement implicite : l'absent est retiré sur la plage remplacée
        if (ev.start === undefined && ev.end === undefined) {
          absent.start = null;
          absent.end = null;
          absentIds.add(absent.id);
        } else absent.blocks.push([start, end]);
      }
      const rid = known?.id ?? `remp_${norm(ev.name).replace(/[^a-z0-9]+/g, '_')}`;
      const existing = find(rid);
      if (existing) {
        conflicts.push({ severity: 'error', message: `${ev.name} est déjà prévu ce jour : utiliser « ajouter » ou une affectation.`, eventId: ev.id });
        continue;
      }
      persons.push({
        id: rid,
        name: known?.name ?? ev.name,
        kind: 'aed',
        start,
        end,
        blocks: [],
        columnId: absent.columnId,
        replaces: absent.id,
        mealMovable: false,
        forbidden: [],
      });
    } else if (ev.type === 'addPerson') {
      effectiveEvents++;
      const known = ev.personId ? personById.get(ev.personId) : undefined;
      const rid = known?.id ?? `ajout_${norm(ev.name).replace(/[^a-z0-9]+/g, '_')}`;
      if (find(rid)) {
        conflicts.push({ severity: 'error', message: `${ev.name} est déjà prévu ce jour.`, eventId: ev.id });
        continue;
      }
      persons.push({ id: rid, name: known?.name ?? ev.name, kind: known?.kind ?? 'aed', start: ev.start, end: ev.end, blocks: [], columnId: null, extra: true, mealMovable: false, forbidden: [] });
    }
  }
  if (events.some((e) => e.type === 'forceRole')) effectiveEvents++;

  // --- 3. Missions issues des cases du planning de base
  const missions: Mission[] = [];
  const replacementOf = new Map<string, string>(); // absent -> remplaçant
  for (const p of persons) if (p.replaces) replacementOf.set(p.replaces, p.id);

  const holderFor = (colId: string): string | null => {
    const pid = columnPerson(plan, colId);
    if (!pid) return null;
    const rep = replacementOf.get(pid);
    return rep ?? pid;
  };

  for (const cell of plan.cells) {
    if (cell.dark) continue;
    const paras = missionParas(cell);
    const text = paraText(paras);
    if (!text) continue;
    const parsed = parseLabel(text);
    const [s, e] = effectiveInterval(cell, text);
    if (e <= s) continue;
    const roles = parsed.roles;
    const holder = holderFor(cell.col);
    const colKind = plan.columns.find((c) => c.id === cell.col)?.kind;
    const isMealOnly = roles.length === 1 && roles[0] === 'REPAS';
    const meal = roles.includes('REPAS');
    const info = roles.length === 1 && roles[0] === 'INFOS';
    let category: MissionCategory;
    if (roles.length === 0) category = 'custom';
    else if (isMealOnly || info) category = 'personal';
    else if (parsed.optional) category = 'secondary';
    else if (roles.some((r) => ROLES[r].kind === 'mandatory')) category = 'mandatory';
    else category = 'secondary';
    const morningBureau = roles.includes('BUREAU') && s <= 7 * 60 + 45 && !parsed.sequence;
    const cpeOnly = colKind === 'cpe' && roles.includes('BUS') && s < 9 * 60;
    const indivisible = !(roles.length > 0 && roles.every((r) => DIVISIBLE.includes(r)) && !parsed.sequence);
    // consignes : aide bureau / gestion jamais sur 11h05-11h45 ni 12h05-12h10, pas d'aide bureau le midi
    const pieces = fillerPieces(roles, s, e);
    if (pieces) {
      pieces.forEach(([a, b], k) =>
        missions.push({
          id: `m_${cell.id}_${k}`, parent: `m_${cell.id}`, start: a, end: b, paras, text, roles, category, indivisible: false,
          meal, info, refHolder: holder, cpeOnly: false, aedOnly: false, morningBureau: false, cellId: null,
        }),
      );
      continue;
    }
    missions.push({
      id: `m_${cell.id}`,
      parent: `m_${cell.id}`,
      start: s,
      end: e,
      paras,
      text,
      roles,
      category,
      indivisible,
      meal,
      info,
      refHolder: holder,
      cpeOnly,
      aedOnly: morningBureau,
      morningBureau,
      cellId: cell.id,
      ...(cell.locked && holder ? { fixedHolder: holder, fixedReason: 'lock' as const } : {}),
    });
  }

  // personnes ajoutées présentes au midi : repas habituel des AED (11h10-11h45)
  for (const p of persons) {
    if (!p.extra || p.kind !== 'aed' || p.start === null || p.end === null) continue;
    if (!(p.start <= AED_MEAL[0] && p.end >= AED_MEAL[1] && p.end - p.start >= 5 * 60)) continue;
    missions.push({
      id: `m_repas_${p.id}`, parent: `m_repas_${p.id}`, start: AED_MEAL[0], end: AED_MEAL[1],
      paras: autoParas('REPAS'), text: 'REPAS', roles: ['REPAS'], category: 'personal', indivisible: true,
      meal: true, info: false, refHolder: p.id, cpeOnly: false, aedOnly: false, morningBureau: false,
      cellId: null, added: true,
    });
  }

  // demandes non couvertes de la version précédente
  for (const d of input.previousDeficits ?? []) {
    if (d.suppression && d.confirmed) continue;
    const text = d.label;
    missions.push({
      id: `m_def_${d.missionId}`,
      parent: `m_def_${d.missionId}`,
      start: d.start,
      end: d.end,
      paras: autoParas(text),
      text,
      roles: d.roles,
      category: d.mandatory ? 'mandatory' : 'secondary',
      indivisible: !d.roles.every((r) => DIVISIBLE.includes(r)),
      meal: false,
      info: false,
      refHolder: null,
      cpeOnly: false,
      aedOnly: d.roles.includes('BUREAU') && d.start <= 7 * 60 + 45,
      morningBureau: d.roles.includes('BUREAU') && d.start <= 7 * 60 + 45,
      cellId: null,
      added: true,
    });
  }

  // Option vendredi : forcer 2 mises en rang à 16h05
  if (weekday === 'vendredi' && settings.vendrediRangs === 'forcer2') {
    const t0 = 16 * 60 + 5;
    const t1 = 16 * 60 + 10;
    for (const role of ['RANG_INF', 'RANG_VS'] as RoleCode[]) {
      if (!missions.some((m) => m.roles.includes(role) && m.start <= t0 && m.end >= t1)) {
        missions.push({
          id: `m_rule_${role}_${t0}`, parent: `m_rule_${role}_${t0}`, start: t0, end: t1,
          paras: autoParas(ROLES[role].canonical), text: ROLES[role].canonical, roles: [role],
          category: 'mandatory', indivisible: true, meal: false, info: false, refHolder: null,
          cpeOnly: false, aedOnly: false, morningBureau: false, cellId: null, added: true,
        });
      }
    }
  }

  // Contraintes « affecter X au poste R »
  for (const ev of events) {
    if (ev.type !== 'forceRole') continue;
    const p = find(ev.person);
    if (!p || p.start === null) {
      conflicts.push({ severity: 'error', message: `Affectation impossible : ${ev.person} n'est pas présent.`, eventId: ev.id, action: 'remove-event' });
      continue;
    }
    const targets = missions.filter((m) => m.roles.includes(ev.role) && overlaps(m.start, m.end, ev.start, ev.end) && m.category !== 'personal');
    if (targets.length === 0) {
      const text = ROLES[ev.role].canonical;
      missions.push({
        id: `m_force_${ev.id}`, parent: `m_force_${ev.id}`, start: ev.start, end: ev.end,
        paras: autoParas(text), text, roles: [ev.role], category: 'mandatory', indivisible: true,
        meal: false, info: false, refHolder: null, cpeOnly: false, aedOnly: false, morningBureau: false,
        cellId: null, added: true, fixedHolder: p.id, fixedReason: 'force',
      });
    } else {
      for (const t of targets) {
        if (t.fixedHolder && t.fixedHolder !== p.id) {
          conflicts.push({ severity: 'error', message: `${t.text} (${fmtRange(t.start, t.end)}) est verrouillé pour un autre titulaire.`, cellId: t.cellId ?? undefined, eventId: ev.id, action: 'unlock' });
          continue;
        }
        t.fixedHolder = p.id;
        t.fixedReason = 'force';
      }
    }
  }

  // --- 4. Bornes atomiques
  const bset = new Set<Minute>();
  for (const r of plan.rows) {
    bset.add(r.start);
    bset.add(r.end);
  }
  for (const m of missions) {
    bset.add(m.start);
    bset.add(m.end);
  }
  for (const p of persons) {
    if (p.start !== null) bset.add(p.start);
    if (p.end !== null) bset.add(p.end);
    for (const [a, b] of p.blocks) {
      bset.add(a);
      bset.add(b);
    }
  }
  if (regenerateFrom !== null) bset.add(regenerateFrom);
  const boundaries = [...bset].sort((a, b) => a - b);

  // --- 5. Segmentation des missions divisibles
  const segmented: Mission[] = [];
  for (const m of missions) {
    if (m.indivisible || m.category === 'personal') {
      segmented.push(m);
      continue;
    }
    const cuts = boundaries.filter((b) => b > m.start && b < m.end);
    if (!cuts.length) {
      segmented.push(m);
      continue;
    }
    const pts = [m.start, ...cuts, m.end];
    for (let i = 0; i < pts.length - 1; i++) {
      segmented.push({ ...m, id: `${m.id}#${pts[i]}`, start: pts[i], end: pts[i + 1] });
    }
  }

  // --- 6. Surplus → secondaire (section 07)
  classifySurplus(segmented);
  const protectedParents = new Set((input.protect ?? []).map((id) => id.split('#')[0]));
  for (const m of segmented) {
    if (m.category === 'secondary' && protectedParents.has(m.parent)) {
      m.category = 'mandatory';
      m.surplusReason = undefined;
    }
  }

  // --- 7. Passé figé (régénération partielle)
  if (regenerateFrom !== null) {
    for (const m of segmented) {
      if (m.start < regenerateFrom && m.refHolder) {
        if (m.end <= regenerateFrom || m.indivisible) {
          m.fixedHolder = m.refHolder;
          m.fixedReason = 'past';
        }
      }
    }
  }

  // --- 8. Conflits de verrous
  for (const m of segmented) {
    if (!m.fixedHolder) continue;
    const p = find(m.fixedHolder);
    if (!p || !isAvailable(p, m.start, m.end)) {
      const who = personById.get(m.fixedHolder)?.name ?? m.fixedHolder;
      if (m.fixedReason === 'lock') {
        conflicts.push({ severity: 'error', message: `Case verrouillée incompatible : ${who} n'est pas disponible pour « ${m.text} » (${fmtRange(m.start, m.end)}). Déverrouiller la case pour recalculer.`, cellId: m.cellId ?? undefined, action: 'unlock' });
      } else if (m.fixedReason === 'force') {
        conflicts.push({ severity: 'error', message: `Affectation imposée impossible : ${who} n'est pas disponible ${fmtRange(m.start, m.end)}.`, action: 'remove-event' });
      }
      // passé : l'absent a réellement assuré le passé, on garde la trace
      if (m.fixedReason !== 'past') delete m.fixedHolder;
    }
  }

  const links = detectLinks(segmented);

  return {
    weekday,
    date,
    base: plan,
    persons,
    missions: segmented,
    links,
    boundaries,
    settings,
    cpeId,
    regenerateFrom,
    conflicts,
    events,
    effectiveEvents,
  };
}

export function isAvailable(p: CtxPerson, s: Minute, e: Minute): boolean {
  if (p.start === null || p.end === null) return false;
  if (s < p.start || e > p.end) return false;
  return !p.blocks.some(([a, b]) => overlaps(a, b, s, e));
}

function courRank(m: Mission): number {
  // « et vigilance toilettes » d'abord : jamais classé en surplus
  return m.roles.includes('TOILETTES') ? 0 : 1;
}

/**
 * Postes de surplus : au-delà de 2 tours des cours simultanés (récréations, midi et
 * autres moments), rang ou couloir supplémentaire.
 */
export function classifySurplus(missions: Mission[]): void {
  const mand = missions.filter((m) => m.category === 'mandatory');
  // tours des cours : toujours 2 (récréations et midi jusqu'à la mise en rang)
  const cours = mand.filter((m) => isTourDesCours(m.roles));
  for (const m of cours) {
    const concurrent = cours.filter((o) => overlaps(o.start, o.end, m.start, m.end)).sort((a, b) => courRank(a) - courRank(b) || a.start - b.start || (a.id < b.id ? -1 : 1));
    const idx = concurrent.indexOf(m);
    if (idx >= MIN_COURS) {
      m.category = 'secondary';
      m.surplusReason = within(m.start, m.end, MIDI) ? '3e tour des cours (midi)' : '3e tour des cours';
    }
  }
  // rangs
  for (const m of mand.filter((x) => x.roles.length === 1 && x.roles[0] === 'RANG')) {
    const inf = mand.some((o) => o.roles.includes('RANG_INF') && overlaps(o.start, o.end, m.start, m.end));
    const vs = mand.some((o) => o.roles.includes('RANG_VS') && overlaps(o.start, o.end, m.start, m.end));
    if (inf && vs) {
      m.category = 'secondary';
      m.surplusReason = 'rang supplémentaire';
    }
  }
  // couloirs
  for (const m of mand.filter((x) => x.roles.length === 1 && x.roles[0] === 'COULOIR')) {
    const a = mand.some((o) => o.roles.includes('COULOIR_A') && overlaps(o.start, o.end, m.start, m.end));
    const b = mand.some((o) => o.roles.includes('COULOIR_B') && overlaps(o.start, o.end, m.start, m.end));
    if (a || b) {
      m.category = 'secondary';
      m.surplusReason = '3e couloir';
    }
  }
}

/** Liens de titulaire (A/B, rang infirmerie, chaîne de midi, fermeture) présents dans le modèle. */
export function detectLinks(missions: Mission[]): Link[] {
  const links: Link[] = [];
  const mand = missions.filter((m) => m.category === 'mandatory' && m.refHolder);
  const has = (m: Mission, r: RoleCode) => m.roles.includes(r);
  const sameHolder = (a: Mission, b: Mission) => a.refHolder === b.refHolder;
  const push = (a: Mission, b: Mission, kind: Link['kind']) => {
    if (!links.some((l) => l.a === a.id && l.b === b.id)) links.push({ a: a.id, b: b.id, kind });
  };
  for (const a of mand) {
    for (const b of mand) {
      if (a === b || !sameHolder(a, b)) continue;
      // permanence sortante -> couloir B
      if (has(a, 'PERM') && has(b, 'COULOIR_B') && b.start >= a.end - 5 && b.start <= a.end) push(a, b, 'couloirB');
      // couloir A -> permanence suivante
      if (has(a, 'COULOIR_A') && has(b, 'PERM') && b.start === a.end) push(a, b, 'couloirA');
      // rang infirmerie -> permanence suivante
      if (has(a, 'RANG_INF') && has(b, 'PERM') && b.start === a.end) push(a, b, 'rangInf');
      // chaîne de midi : permanence -> repas+réfectoire -> réfectoire
      if (has(a, 'PERM') && b.meal && has(b, 'REFECTOIRE') && b.start === a.end) push(a, b, 'midi');
      if (a.meal && has(a, 'REFECTOIRE') && has(b, 'REFECTOIRE') && !b.meal && b.start === a.end) push(a, b, 'midi');
      // la personne du bureau du matin assure la permanence de 11h à 11h45
      if (has(a, 'BUREAU') && has(b, 'PERM') && a.end >= 10 * 60 + 55 && a.end <= 11 * 60 + 10 && b.start >= 11 * 60 && b.start <= 11 * 60 + 15 && b.end <= 11 * 60 + 45) push(a, b, 'bureauPerm');
      // bureau -> fermeture des portes
      if (has(a, 'BUREAU') && has(b, 'FERMETURE') && b.start === a.end) push(a, b, 'fermeture');
    }
  }
  return links;
}

/**
 * Découpe une mission d'aide bureau / gestion des entrées-sorties hors des plages interdites.
 * Retourne null si la mission n'est pas concernée ou reste intacte.
 */
export function fillerPieces(roles: RoleCode[], s: Minute, e: Minute): [Minute, Minute][] | null {
  if (!roles.length || !roles.every((r) => r === 'AIDE_BUREAU' || r === 'GESTION')) return null;
  const banned: [Minute, Minute][] = [...NO_FILLER];
  if (roles.includes('AIDE_BUREAU')) banned.push([AIDE_BUREAU_WINDOW[1], MIDI[1]]);
  if (!banned.some(([a, b]) => s < b && a < e)) return null;
  let out: [Minute, Minute][] = [[s, e]];
  for (const [a, b] of banned) {
    out = out.flatMap(([x, y]): [Minute, Minute][] => (y <= a || b <= x ? [[x, y]] : ([[x, a], [b, y]] as [Minute, Minute][]).filter(([u, v]) => v - u >= 5)));
  }
  return out;
}

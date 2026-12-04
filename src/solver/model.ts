/**
 * Modèle MILP binaire (section 08) :
 *   x[p,j] ∈ {0,1}  p assure la mission entière j
 *   u[j]            poste obligatoire manquant
 *   s[j]            surplus secondaire non couvert (suppression à confirmer)
 *   d[p,t]          minute(s) modifiée(s) par rapport au planning de base
 */
import type { Minute } from '../domain/time';
import type { RoleCode } from '../domain/roles';
import { isAvailable, type CtxPerson, type DayContext, type Mission } from './context';
import { LpModel, type Term } from './lp';
import { cpePriority } from '../domain/houseRules';

export type Mode = 'normal' | 'extreme';

export interface MilpBuild {
  model: LpModel;
  /** nom de variable -> [personId, missionId] */
  x: Map<string, [string, string]>;
  /** missionId -> nom de variable u/s */
  unmet: Map<string, string>;
  objectives: Record<ObjectiveKey, Term[]>;
  /** missions alternatives de repas créées pour ce modèle */
  extraMissions: Mission[];
  /** missions obligatoires/secondaires sans aucun candidat possible */
  impossible: string[];
}

export type ObjectiveKey = 'bureau' | 'unmetCount' | 'unmetMinutes' | 'cpe' | 'aed' | 'secondary' | 'balance';

export interface ModeRules {
  permMax: number;
  cpePerm: boolean;
  cpeCap: number | null;
  /** missions rétrogradées en secondaire (concessions) */
  downgrade: Set<string>;
}

export function modeRules(ctx: DayContext, mode: Mode): ModeRules {
  const st = ctx.settings;
  if (mode === 'normal') return { permMax: st.permMaxNormal, cpePerm: false, cpeCap: st.cpeMaxExtra, downgrade: new Set() };
  // extrême : 4 permanences, permanence CPE, plafond CPE levé, bus du soir réduit à 1 (après accord)
  const downgrade = new Set<string>();
  const eveningBus = ctx.missions
    .filter((m) => m.category === 'mandatory' && m.roles.length === 1 && m.roles[0] === 'BUS' && m.start >= 17 * 60)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (eveningBus.length >= 2) for (const m of eveningBus.slice(1)) downgrade.add(m.id);
  return { permMax: st.permMaxExtreme, cpePerm: true, cpeCap: null, downgrade };
}

function canHold(p: CtxPerson, m: Mission, rules: ModeRules): boolean {
  if (!isAvailable(p, m.start, m.end)) return false;
  if (m.fixedHolder) return m.fixedHolder === p.id;
  if (m.category === 'personal' || m.category === 'custom') return m.refHolder === p.id;
  if (m.cpeOnly && p.kind !== 'cpe') return false;
  if (m.aedOnly && p.kind !== 'aed') return false;
  if (p.kind === 'cpe' && m.refHolder !== p.id) {
    // CPE : portillons en priorité, tours des cours du midi, bureau 11h-11h45 ; permanence en dernier recours
    if (m.morningBureau) return false;
    if (cpePriority(m.roles, m.start, m.end, { permAllowed: rules.cpePerm }) === null) return false;
  }
  if (m.roles.some((r: RoleCode) => p.forbidden.includes(r))) return false;
  if (m.meal && m.refHolder !== p.id) {
    if (p.kind === 'cpe') return false;
    // la surveillance réfectoire de 11h45 se fait avec le repas : un AED peut la reprendre
    // en renonçant à son repas habituel ; sinon, seulement si son repas est déplaçable
    if (!m.roles.includes('REFECTOIRE') && !p.mealMovable) return false;
  }
  return true;
}

export function buildMilp(ctx: DayContext, mode: Mode): MilpBuild {
  const rules = modeRules(ctx, mode);
  const model = new LpModel();
  const x = new Map<string, [string, string]>();
  const unmet = new Map<string, string>();
  const persons = ctx.persons.filter((p) => p.start !== null);
  const pIdx = new Map(persons.map((p, i) => [p.id, i]));
  const missions: Mission[] = [...ctx.missions];
  const extraMissions: Mission[] = [];

  // alternatives de repas pour les personnes autorisées
  const mealWindows = new Map<string, [Minute, Minute]>();
  for (const m of ctx.missions) if (m.meal && m.category === 'personal' && m.start >= 11 * 60 && m.start <= 13 * 60) mealWindows.set(`${m.start}-${m.end}`, [m.start, m.end]);
  for (const p of persons) {
    if (!p.mealMovable) continue;
    const own = ctx.missions.filter((m) => m.meal && m.refHolder === p.id);
    for (const [key, [s, e]] of mealWindows) {
      if (own.some((o) => o.start === s && o.end === e)) continue;
      const mm: Mission = {
        id: `meal_${p.id}_${key}`, parent: `meal_${p.id}_${key}`, start: s, end: e,
        paras: [{ runs: [{ text: 'REPAS', highlight: 'yellow' }] }], text: 'REPAS', roles: ['REPAS'],
        category: 'personal', indivisible: true, meal: true, info: false, refHolder: p.id,
        cpeOnly: false, aedOnly: false, morningBureau: false, cellId: null, added: true,
      };
      extraMissions.push(mm);
      missions.push(mm);
    }
  }
  const mIdx = new Map(missions.map((m, i) => [m.id, i]));
  const xv = (p: CtxPerson, m: Mission) => `x${pIdx.get(p.id)}_${mIdx.get(m.id)}`;
  const xOf = new Map<string, string>(); // `${pid}|${mid}` -> var

  for (const m of missions) {
    for (const p of persons) {
      if (!canHold(p, m, rules)) continue;
      const name = model.addVar(xv(p, m), 'bin');
      x.set(name, [p.id, m.id]);
      xOf.set(`${p.id}|${m.id}`, name);
      if (m.fixedHolder === p.id) model.fix(name, 1);
    }
  }
  const varsOfMission = (m: Mission) => persons.map((p) => xOf.get(`${p.id}|${m.id}`)).filter((v): v is string => !!v);

  // --- couverture
  const impossible: string[] = [];
  const objectives: Record<ObjectiveKey, Term[]> = { bureau: [], unmetCount: [], unmetMinutes: [], cpe: [], aed: [], secondary: [], balance: [] };
  const parentUnmet = new Map<string, string>();
  for (const m of missions) {
    const vs = varsOfMission(m);
    if (m.fixedReason === 'past' && vs.length === 0) continue; // passé assuré par un absent
    if (m.category === 'personal') {
      if (m.info && vs.length) model.fix(vs[0], 1);
      continue;
    }
    if (m.category === 'custom') {
      if (vs.length) model.fix(vs[0], 1);
      continue;
    }
    const mandatory = m.category === 'mandatory' && !rules.downgrade.has(m.id);
    const uName = model.addVar(`${mandatory ? 'u' : 's'}${mIdx.get(m.id)}`, 'cont', 0, 1);
    unmet.set(m.id, uName);
    if (vs.length === 0) impossible.push(m.id);
    model.add([...vs.map((v) => ({ v, c: 1 })), { v: uName, c: 1 }], '=', 1, 'cov');
    const dur = m.end - m.start;
    if (mandatory) {
      // une demande = une mission d'origine (les segments d'une même mission comptent une fois)
      if (m.parent === m.id) objectives.unmetCount.push({ v: uName, c: 1 });
      else {
        let z = parentUnmet.get(m.parent);
        if (!z) {
          z = model.addVar(`z${parentUnmet.size}`, 'cont', 0, 1);
          parentUnmet.set(m.parent, z);
          objectives.unmetCount.push({ v: z, c: 1 });
        }
        model.add([{ v: z, c: 1 }, { v: uName, c: -1 }], '>=', 0, 'zp');
      }
      objectives.unmetMinutes.push({ v: uName, c: dur });
      if (m.morningBureau) objectives.bureau.push({ v: uName, c: 1 });
    } else {
      objectives.secondary.push({ v: uName, c: 1 });
    }
  }

  // --- non-chevauchement par intervalle atomique
  const B = ctx.boundaries;
  for (const p of persons) {
    const mine = missions.filter((m) => xOf.has(`${p.id}|${m.id}`));
    for (let i = 0; i < B.length - 1; i++) {
      const t0 = B[i];
      const t1 = B[i + 1];
      const cover = mine.filter((m) => m.start <= t0 && m.end >= t1);
      if (cover.length >= 2) model.add(cover.map((m) => ({ v: xOf.get(`${p.id}|${m.id}`)!, c: 1 })), '<=', 1, 'ov');
    }
  }

  // --- permanences : plafond et successives
  const perms = missions.filter((m) => m.roles.includes('PERM') && m.category !== 'personal').sort((a, b) => a.start - b.start);
  const permCount = new Map<string, Term[]>();
  for (const p of persons) {
    const terms = perms.map((m) => xOf.get(`${p.id}|${m.id}`)).filter((v): v is string => !!v).map((v) => ({ v, c: 1 }));
    permCount.set(p.id, terms);
    if (terms.length) model.add(terms, '<=', rules.permMax, 'perm');
  }
  const gap = ctx.settings.consecutiveGap;
  for (let i = 0; i < perms.length; i++) {
    for (let k = 0; k < perms.length; k++) {
      const a = perms[i];
      const b = perms[k];
      if (a === b || b.start < a.end || b.start - a.end > gap) continue;
      for (const p of persons) {
        if (a.refHolder === p.id && b.refHolder === p.id) continue; // exception du modèle conservée
        const va = xOf.get(`${p.id}|${a.id}`);
        const vb = xOf.get(`${p.id}|${b.id}`);
        if (va && vb) model.add([{ v: va, c: 1 }, { v: vb, c: 1 }], '<=', 1, 'consec');
      }
    }
  }

  // --- liens de titulaire
  const byId = new Map(missions.map((m) => [m.id, m]));
  for (const l of ctx.links) {
    const a = byId.get(l.a);
    const b = byId.get(l.b);
    if (!a || !b) continue;
    const ua = unmet.get(a.id);
    const ub = unmet.get(b.id);
    for (const p of persons) {
      const va = xOf.get(`${p.id}|${a.id}`);
      const vb = xOf.get(`${p.id}|${b.id}`);
      if (!va && !vb) continue;
      // x[p,a] - x[p,b] <= u[b]  ;  x[p,b] - x[p,a] <= u[a]
      const t1: Term[] = [];
      if (va) t1.push({ v: va, c: 1 });
      if (vb) t1.push({ v: vb, c: -1 });
      if (ub) t1.push({ v: ub, c: -1 });
      model.add(t1, '<=', 0, 'lnk');
      const t2: Term[] = [];
      if (vb) t2.push({ v: vb, c: 1 });
      if (va) t2.push({ v: va, c: -1 });
      if (ua) t2.push({ v: ua, c: -1 });
      model.add(t2, '<=', 0, 'lnk');
    }
  }

  // --- repas : exactement un repas pour chaque personne qui en avait un
  for (const p of persons) {
    const own = missions.filter((m) => m.meal && m.refHolder === p.id && xOf.has(`${p.id}|${m.id}`));
    // options : son repas, les repas combinés avec la surveillance réfectoire, tout repas s'il est déplaçable
    const options = missions.filter((m) => m.meal && xOf.has(`${p.id}|${m.id}`));
    if (!options.length) continue;
    model.add(options.map((m) => ({ v: xOf.get(`${p.id}|${m.id}`)!, c: 1 })), own.length ? '=' : '<=', 1, 'meal');
  }

  // --- CPE : minutes ajoutées et plafond de missions supplémentaires
  const cpe = persons.find((p) => p.kind === 'cpe');
  if (cpe) {
    const added = missions.filter((m) => m.refHolder !== cpe.id && m.category !== 'personal' && xOf.has(`${cpe.id}|${m.id}`));
    // priorités : portillon (1) < tours des cours du midi (2) < bureau 11h-11h45 (3) < permanence (5)
    for (const m of added) objectives.cpe.push({ v: xOf.get(`${cpe.id}|${m.id}`)!, c: (m.end - m.start) * (cpePriority(m.roles, m.start, m.end, { permAllowed: true }) ?? 4) });
    if (rules.cpeCap !== null && added.length) {
      const parents = new Map<string, string>();
      for (const m of added) {
        let y = parents.get(m.parent);
        if (!y) {
          y = model.addVar(`y${parents.size}`, 'cont', 0, 1);
          parents.set(m.parent, y);
        }
        model.add([{ v: y, c: 1 }, { v: xOf.get(`${cpe.id}|${m.id}`)!, c: -1 }], '>=', 0, 'cap');
      }
      model.add([...parents.values()].map((v) => ({ v, c: 1 })), '<=', rules.cpeCap, 'cpecap');
    }
  }

  // --- minutes AED modifiées
  let dn = 0;
  for (const p of persons) {
    if (p.kind === 'cpe') continue;
    const mine = missions.filter((m) => m.category !== 'personal' && xOf.has(`${p.id}|${m.id}`));
    for (let i = 0; i < B.length - 1; i++) {
      const t0 = B[i];
      const t1 = B[i + 1];
      if (!isAvailable(p, t0, t1)) continue;
      const cover = mine.filter((m) => m.start <= t0 && m.end >= t1);
      if (!cover.length) continue;
      const baseM = cover.filter((m) => m.refHolder === p.id);
      const newM = cover.filter((m) => m.refHolder !== p.id);
      const d = model.addVar(`d${dn++}`, 'cont', 0, 1);
      for (const m of newM) model.add([{ v: d, c: 1 }, { v: xOf.get(`${p.id}|${m.id}`)!, c: -1 }], '>=', 0, 'dn');
      if (baseM.length) model.add([{ v: d, c: 1 }, ...baseM.map((m) => ({ v: xOf.get(`${p.id}|${m.id}`)!, c: 1 }))], '>=', 1, 'db');
      objectives.aed.push({ v: d, c: t1 - t0 });
    }
  }

  // --- équilibre des permanences entre AED disponibles (journée quasi complète)
  const balanced = persons.filter((p) => p.kind === 'aed' && p.start !== null && p.end! - p.start >= 6 * 60 && (permCount.get(p.id)?.length ?? 0) > 0);
  if (balanced.length >= 2) {
    const M = model.addVar('pmax', 'cont', 0, 10);
    const mn = model.addVar('pmin', 'cont', 0, 10);
    for (const p of balanced) {
      const t = permCount.get(p.id)!;
      model.add([{ v: M, c: 1 }, ...t.map((x2) => ({ v: x2.v, c: -1 }))], '>=', 0, 'bal');
      model.add([{ v: mn, c: 1 }, ...t.map((x2) => ({ v: x2.v, c: -1 }))], '<=', 0, 'bal');
    }
    objectives.balance.push({ v: M, c: 1000 }, { v: mn, c: -1000 });
  }
  // --- transitions : fragmentation des missions divisibles
  let wn = 0;
  const byParent = new Map<string, Mission[]>();
  for (const m of missions) {
    if (m.id === m.parent) continue;
    const arr = byParent.get(m.parent) ?? [];
    arr.push(m);
    byParent.set(m.parent, arr);
  }
  for (const segs of byParent.values()) {
    segs.sort((a, b) => a.start - b.start);
    for (let i = 0; i < segs.length - 1; i++) {
      for (const p of persons) {
        const a = xOf.get(`${p.id}|${segs[i].id}`);
        const b = xOf.get(`${p.id}|${segs[i + 1].id}`);
        if (!a && !b) continue;
        const w = model.addVar(`w${wn++}`, 'cont', 0, 1);
        if (a && b) {
          model.add([{ v: w, c: 1 }, { v: a, c: -1 }, { v: b, c: 1 }], '>=', 0, 'tr');
          model.add([{ v: w, c: 1 }, { v: b, c: -1 }, { v: a, c: 1 }], '>=', 0, 'tr');
        } else model.add([{ v: w, c: 1 }, { v: (a ?? b)!, c: -1 }], '>=', 0, 'tr');
        objectives.balance.push({ v: w, c: 1 });
      }
    }
  }
  return { model, x, unmet, objectives, extraMissions, impossible };
}

export const PROFILE_ORDER: Record<'A' | 'B', ObjectiveKey[]> = {
  A: ['bureau', 'unmetCount', 'unmetMinutes', 'cpe', 'aed', 'secondary', 'balance'],
  B: ['bureau', 'unmetCount', 'unmetMinutes', 'aed', 'cpe', 'secondary', 'balance'],
};

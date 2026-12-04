/**
 * Vérification indépendante du solveur (section 10) : balayage des bornes du
 * planning produit, sans réutiliser les contraintes MILP. Chaque anomalie porte
 * un ruleId, un intervalle, les personnes, la gravité et une explication.
 */
import { paraText, parseLabel, ROLES, type RoleCode } from './roles';
import { fmtRange, overlaps, type Minute } from './time';
import type { Deficit, GridCell, Issue, Plan, RuleSettings } from './types';
import { AIDE_BUREAU_WINDOW, cpePriority, isTourDesCours, MIDI, MIN_COURS, NO_FILLER, RECREATIONS } from './houseRules';
import { effectiveInterval, isAvailable, missionParas, type DayContext, type Mission } from '../solver/context';

export interface ValidateInput {
  plan: Plan;
  ctx: DayContext;
  deficits: Deficit[];
  mode: 'normal' | 'extreme';
  /** Clés d'anomalies déjà présentes dans le modèle */
  referenceKeys?: Set<string>;
  /** Exceptions validées explicitement (clés) */
  acceptedKeys?: Set<string>;
}

interface CellInfo {
  cell: GridCell;
  person: string | null;
  kind: string;
  roles: RoleCode[];
  start: Minute;
  end: Minute;
  text: string;
  sequence: boolean;
}

export function issueKey(i: Pick<Issue, 'ruleId' | 'start' | 'persons'>): string {
  return `${i.ruleId}@${i.start}@${[...i.persons].sort().join(',')}`;
}

function cellInfos(plan: Plan): CellInfo[] {
  const colById = new Map(plan.columns.map((c) => [c.id, c]));
  const out: CellInfo[] = [];
  for (const cell of plan.cells) {
    const col = colById.get(cell.col);
    if (!col || cell.dark || !col.personId) continue;
    const paras = missionParas(cell);
    const text = paraText(paras);
    if (!text) continue;
    const parsed = parseLabel(text);
    const [s, e] = effectiveInterval(cell, text);
    out.push({ cell, person: col.personId, kind: col.kind, roles: parsed.roles, start: s, end: e, text, sequence: parsed.sequence });
  }
  return out;
}

function mandatoryRoles(m: Mission): RoleCode[] {
  return m.roles.filter((r) => ROLES[r].kind === 'mandatory' || r === 'REPAS');
}

export function validatePlan(input: ValidateInput): Issue[] {
  const { plan, ctx, deficits, mode } = input;
  const st: RuleSettings = ctx.settings;
  const issues: Issue[] = [];
  const infos = cellInfos(plan);
  const add = (i: Issue) => {
    const key = issueKey(i);
    if (input.referenceKeys?.has(key)) {
      i.inReference = true;
      if (i.severity === 'error') i.severity = 'info';
      i.message += ' (exception du modèle conservée)';
    }
    if (input.acceptedKeys?.has(key)) {
      i.accepted = true;
      i.severity = 'info';
    }
    issues.push(i);
  };
  const personName = (id: string) => ctx.persons.find((p) => p.id === id)?.name ?? id;

  // 1. Chevauchements dans une colonne
  const byCol = new Map<string, GridCell[]>();
  for (const c of plan.cells) {
    const arr = byCol.get(c.col) ?? [];
    arr.push(c);
    byCol.set(c.col, arr);
  }
  for (const [col, cs] of byCol) {
    cs.sort((a, b) => a.start - b.start);
    for (let i = 0; i < cs.length - 1; i++) {
      if (cs[i].end > cs[i + 1].start) {
        const pid = plan.columns.find((c) => c.id === col)?.personId ?? col;
        add({ ruleId: 'CHEVAUCHEMENT', severity: 'error', start: cs[i + 1].start, end: Math.min(cs[i].end, cs[i + 1].end), persons: [pid], message: `Deux affectations simultanées pour ${personName(pid)} ${fmtRange(cs[i + 1].start, Math.min(cs[i].end, cs[i + 1].end))}.` });
      }
    }
  }

  // 2. Disponibilités, compétences, double poste
  for (const ci of infos) {
    const p = ctx.persons.find((x) => x.id === ci.person);
    if (!p) continue;
    if (ci.cell.origin === 'past') continue;
    if (!isAvailable(p, ci.start, ci.end)) {
      add({ ruleId: 'DISPONIBILITE', severity: 'error', start: ci.start, end: ci.end, persons: [p.id], message: `${p.name} n'est pas disponible ${fmtRange(ci.start, ci.end)} (« ${ci.text} »).` });
    }
    if (p.kind === 'cpe' && ci.roles.includes('PERM') && mode === 'normal') {
      add({ ruleId: 'CPE_PERMANENCE', severity: 'error', start: ci.start, end: ci.end, persons: [p.id], message: `Permanence CPE ${fmtRange(ci.start, ci.end)} : uniquement en mode extrême.` });
    }
    if (p.kind === 'cpe' && ci.roles.includes('BUREAU') && ci.start <= 7 * 60 + 45) {
      add({ ruleId: 'BUREAU_CPE', severity: 'error', start: ci.start, end: ci.end, persons: [p.id], message: 'Le bureau du matin est tenu par un AED, jamais par la CPE.' });
    }
    if (ci.roles.includes('PORTILLON') && ci.roles.includes('BUREAU') && !ci.sequence) {
      add({ ruleId: 'PORTILLON_BUREAU', severity: 'error', start: ci.start, end: ci.end, persons: [p.id], message: `Portillon et bureau simultanés pour ${p.name} sans bascule explicite.` });
    }
    for (const r of ci.roles) {
      if (p.forbidden.includes(r)) add({ ruleId: 'RESTRICTION', severity: 'error', start: ci.start, end: ci.end, persons: [p.id], message: `${p.name} ne doit pas assurer « ${ROLES[r].label} ».` });
    }
  }

  // 3. Permanences : nombre et successives
  const permMax = mode === 'normal' ? st.permMaxNormal : st.permMaxExtreme;
  const persons = [...new Set(infos.map((i) => i.person!))];
  for (const pid of persons) {
    const perms = infos.filter((i) => i.person === pid && i.roles.includes('PERM')).sort((a, b) => a.start - b.start);
    if (perms.length > permMax) {
      add({ ruleId: 'PERM_MAX', severity: 'error', start: perms[0].start, end: perms[perms.length - 1].end, persons: [pid], message: `${personName(pid)} : ${perms.length} permanences (maximum ${permMax} en mode ${mode === 'normal' ? 'normal' : 'extrême'}).` });
    } else if (perms.length === permMax && mode === 'normal' && permMax >= 3) {
      add({ ruleId: 'PERM_CIBLE', severity: 'info', start: perms[0].start, end: perms[perms.length - 1].end, persons: [pid], message: `${personName(pid)} : ${perms.length} permanences (cible maximale atteinte).` });
    }
    for (let i = 0; i < perms.length - 1; i++) {
      const gap = perms[i + 1].start - perms[i].end;
      if (gap >= 0 && gap <= st.consecutiveGap) {
        add({ ruleId: 'PERM_SUCCESSIVES', severity: 'error', start: perms[i].start, end: perms[i + 1].end, persons: [pid], message: `${personName(pid)} : permanences successives ${fmtRange(perms[i].start, perms[i].end)} et ${fmtRange(perms[i + 1].start, perms[i + 1].end)}.` });
      }
    }
  }

  // 4. Bureau du matin : un seul AED sur toute la plage
  for (const m of ctx.missions.filter((x) => x.morningBureau && x.category === 'mandatory')) {
    if (deficits.some((d) => d.mandatory && overlaps(d.start, d.end, m.start, m.end) && d.roles.includes('BUREAU'))) continue;
    const holders = infos.filter((i) => i.roles.includes('BUREAU') && overlaps(i.start, i.end, m.start, m.end));
    const full = holders.find((h) => h.start <= m.start && h.end >= m.end);
    if (!full && holders.length) {
      add({ ruleId: 'BUREAU_INDIVISIBLE', severity: 'error', start: m.start, end: m.end, persons: holders.map((h) => h.person!), message: `Bureau ${fmtRange(m.start, m.end)} morcelé : un même AED doit tenir toute la plage.` });
    }
  }

  // 5. Couverture : aucune surveillance obligatoire masquée
  const past = ctx.regenerateFrom;
  for (const m of ctx.missions) {
    if (m.category !== 'mandatory') continue;
    if (past !== null && m.end <= past) continue;
    const need = mandatoryRoles(m);
    if (!need.length) continue;
    const covered = infos.some((i) => i.start <= m.start && i.end >= m.end && need.every((r) => i.roles.includes(r)));
    if (covered) continue;
    const listed = deficits.some((d) => overlaps(d.start, d.end, m.start, m.end) && need.every((r) => d.roles.includes(r)));
    if (listed) {
      add({ ruleId: 'DEFICIT', severity: 'warning', start: m.start, end: m.end, persons: [], missionId: m.id, message: `Poste non couvert (affiché) : ${m.text.replace(/\n/g, ' ')} ${fmtRange(m.start, m.end)}.` });
    } else {
      add({ ruleId: 'COUVERTURE_MASQUEE', severity: 'error', start: m.start, end: m.end, persons: [], missionId: m.id, message: `Surveillance obligatoire non couverte et non signalée : ${m.text.replace(/\n/g, ' ')} ${fmtRange(m.start, m.end)}.` });
    }
  }

  // 6. Liens de titulaire
  const mById = new Map(ctx.missions.map((m) => [m.id, m]));
  const holderOf = (m: Mission): string | null => {
    const need = mandatoryRoles(m);
    const h = infos.find((i) => i.start <= m.start && i.end >= m.end && need.every((r) => i.roles.includes(r)));
    return h?.person ?? null;
  };
  const LINK_LABEL: Record<string, string> = {
    couloirB: 'surveillance couloir B = permanent sortant',
    couloirA: 'surveillance couloir A = prochain permanent',
    rangInf: 'mise en rang côté infirmerie = titulaire de la permanence suivante',
    midi: 'chaîne de midi (permanence, repas-réfectoire, réfectoire)',
    fermeture: 'bureau puis fermeture des portes par le même titulaire',
    bureauPerm: 'la personne de bureau est celle qui est en permanence de 11h à 11h45',
  };
  for (const l of ctx.links) {
    const a = mById.get(l.a);
    const b = mById.get(l.b);
    if (!a || !b) continue;
    const ha = holderOf(a);
    const hb = holderOf(b);
    if (ha && hb && ha !== hb) {
      add({ ruleId: `LIEN_${l.kind.toUpperCase()}`, severity: 'error', start: a.start, end: b.end, persons: [ha, hb], message: `Lien rompu : ${LINK_LABEL[l.kind] ?? l.kind} (${personName(ha)} / ${personName(hb)}).` });
    }
  }

  // 7. Repas
  for (const p of ctx.persons) {
    if (p.start === null) continue;
    const ownMeals = ctx.missions.filter((m) => m.meal && m.refHolder === p.id && isAvailable(p, m.start, m.end));
    if (!ownMeals.length) continue;
    const meals = infos.filter((i) => i.person === p.id && i.roles.includes('REPAS'));
    if (meals.length === 0) {
      add({ ruleId: 'REPAS_MANQUANT', severity: 'error', start: ownMeals[0].start, end: ownMeals[0].end, persons: [p.id], message: `${p.name} n'a plus de repas.` });
    } else if (meals.length > 1) {
      add({ ruleId: 'REPAS_DOUBLE', severity: 'error', start: meals[0].start, end: meals[1].end, persons: [p.id], message: `${p.name} a deux repas.` });
    }
    for (const ml of meals) {
      const dur = ml.end - ml.start;
      if (dur < st.minMealMinutes) {
        add({
          ruleId: 'REPAS_COURT',
          severity: st.meal25 === 'accepte' ? 'info' : 'warning',
          start: ml.start,
          end: ml.end,
          persons: [p.id],
          message: `Repas de ${dur} min pour ${p.name} (${fmtRange(ml.start, ml.end)}) : minimum annoncé ${st.minMealMinutes} min${st.meal25 === 'accepte' ? ' — exception acceptée' : ' — arbitrage requis'}.`,
        });
      }
    }
  }

  // 8. Verrous
  for (const c of ctx.base.cells.filter((x) => x.locked)) {
    const same = plan.cells.find((x) => x.col === c.col && x.start === c.start && x.end === c.end && paraText(x.paras) === paraText(c.paras));
    if (!same) {
      const pid = ctx.base.columns.find((x) => x.id === c.col)?.personId ?? c.col;
      add({ ruleId: 'VERROU', severity: 'error', start: c.start, end: c.end, persons: [pid], message: `Case verrouillée modifiée : « ${paraText(c.paras)} » ${fmtRange(c.start, c.end)}.` });
    }
  }

  // 9. CPE : plafond de missions ajoutées et pause de midi
  const cpe = ctx.persons.find((p) => p.kind === 'cpe' && p.start !== null);
  if (cpe) {
    const baseCpe = ctx.missions.filter((m) => m.refHolder === cpe.id);
    const cpeCells = infos.filter((i) => i.person === cpe.id);
    const added = cpeCells.filter((i) => !baseCpe.some((m) => m.start <= i.start && m.end >= i.end && m.roles.every((r) => i.roles.includes(r))));
    if (added.length > st.cpeMaxExtra) {
      add({ ruleId: 'CPE_PLAFOND', severity: mode === 'normal' ? 'warning' : 'info', start: added[0].start, end: added[added.length - 1].end, persons: [cpe.id], message: `CPE : ${added.length} missions ajoutées (seuil ${st.cpeMaxExtra}).` });
    }
    const w0 = 12 * 60;
    const w1 = 13 * 60;
    if (cpe.start! <= w0 && cpe.end! >= w1) {
      const busy = cpeCells.filter((i) => overlaps(i.start, i.end, w0, w1)).map((i) => [Math.max(w0, i.start), Math.min(w1, i.end)] as [Minute, Minute]).sort((a, b) => a[0] - b[0]);
      let t = w0;
      let best = 0;
      for (const [a, b] of busy) {
        best = Math.max(best, a - t);
        t = Math.max(t, b);
      }
      best = Math.max(best, w1 - t);
      if (best < st.cpePauseMinutes) {
        add({ ruleId: 'CPE_PAUSE', severity: 'warning', start: w0, end: w1, persons: [cpe.id], message: `CPE : aucune plage libre de ${st.cpePauseMinutes} min entre 12h00 et 13h00.` });
      }
    }
  }

  // 10. Consignes de l'établissement
  houseRuleIssues(infos, ctx, add);

  // 11. Suppressions secondaires proposées
  for (const d of deficits.filter((x) => !x.mandatory)) {
    add({ ruleId: 'SECONDAIRE_SUPPRIME', severity: 'info', start: d.start, end: d.end, persons: [], missionId: d.missionId, message: `Proposition : « ${d.label} » ${fmtRange(d.start, d.end)} non assuré (secondaire, accord requis).` });
  }
  return issues;
}

function houseRuleIssues(infos: CellInfo[], ctx: DayContext, add: (i: Issue) => void) {
  const cpe = ctx.persons.find((p) => p.kind === 'cpe');
  const cours = infos.filter((i) => isTourDesCours(i.roles));
  const coursAt = (a: Minute, b: Minute) => new Set(cours.filter((i) => i.start <= a && i.end >= b).map((i) => i.person)).size;

  // récréations : 2 tours des cours dont un avec vigilance toilettes
  for (const [a, b] of RECREATIONS) {
    if (!ctx.missions.some((m) => isTourDesCours(m.roles) && overlaps(m.start, m.end, a, b))) continue;
    const n = coursAt(a, b);
    if (n < MIN_COURS) {
      add({ ruleId: 'COURS_RECRE', severity: 'warning', start: a, end: b, persons: [], message: `Récréation ${fmtRange(a, b)} : ${n} tour(s) des cours au lieu de ${MIN_COURS}.` });
    } else if (!cours.some((i) => i.start <= a && i.end >= b && i.roles.includes('TOILETTES'))) {
      add({ ruleId: 'COURS_TOILETTES', severity: 'warning', start: a, end: b, persons: [], message: `Récréation ${fmtRange(a, b)} : aucun tour des cours « et vigilance toilettes ».` });
    }
  }

  // midi : 2 tours des cours jusqu'à la mise en rang
  const bounds = [...new Set([MIDI[0], MIDI[1], ...cours.flatMap((i) => [i.start, i.end]), ...ctx.missions.filter((m) => isTourDesCours(m.roles)).flatMap((m) => [m.start, m.end])])]
    .filter((t) => t >= MIDI[0] && t <= MIDI[1])
    .sort((x, y) => x - y);
  let run: { a: Minute; b: Minute; n: number } | null = null;
  const flush = () => {
    if (run) add({ ruleId: 'COURS_MIDI', severity: 'warning', start: run.a, end: run.b, persons: [], message: `Midi ${fmtRange(run.a, run.b)} : ${run.n} tour(s) des cours au lieu de ${MIN_COURS}.` });
    run = null;
  };
  for (let k = 0; k < bounds.length - 1; k++) {
    const [a, b] = [bounds[k], bounds[k + 1]];
    const planned = ctx.missions.some((m) => isTourDesCours(m.roles) && overlaps(m.start, m.end, a, b));
    const n = coursAt(a, b);
    if (planned && n < MIN_COURS) {
      if (run && run.b === a && run.n === n) run.b = b;
      else {
        flush();
        run = { a, b, n };
      }
    } else flush();
  }
  flush();

  for (const ci of infos) {
    if (ci.cell.origin === 'past') continue;
    // aide bureau / gestion des entrées-sorties interdites sur certaines plages
    if (ci.roles.length && ci.roles.every((r) => r === 'AIDE_BUREAU' || r === 'GESTION')) {
      const bad = NO_FILLER.find((w) => overlaps(ci.start, ci.end, w[0], w[1])) ?? (ci.roles.includes('AIDE_BUREAU') && overlaps(ci.start, ci.end, MIDI[0], MIDI[1]) && !(ci.start >= AIDE_BUREAU_WINDOW[0] && ci.end <= AIDE_BUREAU_WINDOW[1]) ? MIDI : undefined);
      if (bad) {
        add({ ruleId: 'FILLER_INTERDIT', severity: 'warning', start: ci.start, end: ci.end, persons: [ci.person!], message: `« ${ci.text} » ${fmtRange(ci.start, ci.end)} : pas d'aide bureau ni de gestion des entrées-sorties ${bad === MIDI ? 'le temps du midi' : fmtRange(bad[0], bad[1])}.` });
      }
    }
    // pas de « portillon puis bus » à 16h
    if (ci.sequence && ci.roles.includes('PORTILLON') && ci.roles.includes('BUS') && overlaps(ci.start, ci.end, 15 * 60 + 55, 16 * 60 + 10) && /portillon[^]*?\bpuis\b[^]*?\bbus\b/i.test(ci.text)) {
      add({ ruleId: 'PORTILLON_BUS', severity: 'error', start: ci.start, end: ci.end, persons: [ci.person!], message: `« ${ci.text} » ${fmtRange(ci.start, ci.end)} : pas de portillon puis bus à 16h.` });
    }
  }

  // CPE : jamais de passage cantine ; remplacements limités
  if (cpe && cpe.start !== null) {
    const own = ctx.missions.filter((m) => m.refHolder === cpe.id);
    for (const ci of infos.filter((i) => i.person === cpe.id && i.cell.origin !== 'past')) {
      if (own.some((m) => m.start <= ci.start && m.end >= ci.end && ci.roles.every((r) => m.roles.includes(r)))) continue;
      if (ci.roles.some((r) => r === 'DP' || r === 'REFECTOIRE')) {
        add({ ruleId: 'CPE_CANTINE', severity: 'error', start: ci.start, end: ci.end, persons: [cpe.id], message: `CPE : pas de passage cantine (« ${ci.text} » ${fmtRange(ci.start, ci.end)}).` });
      } else if (ci.roles.length && cpePriority(ci.roles, ci.start, ci.end, { permAllowed: true }) === null && !ci.roles.includes('PERM')) {
        add({ ruleId: 'CPE_POSTE', severity: 'error', start: ci.start, end: ci.end, persons: [cpe.id], message: `CPE : « ${ci.text} » ${fmtRange(ci.start, ci.end)} hors des remplacements autorisés (portillons, tours des cours du midi, bureau de 11h à 11h45, permanence en dernier recours).` });
      }
    }
  }
}

export function blockingIssues(issues: Issue[]): Issue[] {
  return issues.filter((i) => i.severity === 'error' && !i.inReference && !i.accepted);
}

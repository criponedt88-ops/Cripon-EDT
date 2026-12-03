/**
 * Pipeline de génération (section 10) :
 * normalisation → événements → remplaçants → bornes → demandes → verrous →
 * conflits → MILP → A (préserver la CPE) et B (préserver les EDT) en mode normal →
 * mode extrême si déficit → alternative distincte → vérification indépendante →
 * comparaison minute par minute → explications.
 */
import { paraText, parseLabel } from '../domain/roles';
import { issueKey, validatePlan, blockingIssues } from '../domain/validator';
import type { DayEvent, Deficit, Person, Plan, RuleSettings, Solution, SolutionStats } from '../domain/types';
import { assemblePlan } from './assemble';
import { buildContext, missionParas, type DayContext, type InputConflict, type Mission } from './context';
import { compareByMinute } from './explain';
import { buildMilp, PROFILE_ORDER, type MilpBuild, type Mode } from './model';
import { noGoodCut, solveLex, type HighsLike, type LexResult } from './solve';

export interface GenerateInput {
  base: Plan;
  /** Modèle de référence d'origine (pour les écarts conservés) */
  reference: Plan;
  people: Person[];
  date: string;
  events: DayEvent[];
  settings: RuleSettings;
  previousDeficits?: Deficit[];
  acceptedKeys?: string[];
  protect?: string[];
}

export interface GenerateProgress {
  stage: string;
  profile?: 'A' | 'B';
  mode?: Mode;
  level?: number;
  levels?: number;
}

export interface GenerateResult {
  blocked: boolean;
  conflicts: InputConflict[];
  solutions: Solution[];
  /** Candidats en mode extrême (concessions à confirmer) */
  extreme: Solution[];
  referenceIssues: ReturnType<typeof validatePlan>;
  notes: string[];
  elapsedMs: number;
}

export function referenceKeys(input: Pick<GenerateInput, 'reference' | 'people' | 'date' | 'settings'>): { keys: Set<string>; issues: ReturnType<typeof validatePlan> } {
  const ctx = buildContext({ base: input.reference, people: input.people, date: input.date, events: [], settings: input.settings });
  const issues = validatePlan({ plan: input.reference, ctx, deficits: [], mode: 'normal' });
  return { keys: new Set(issues.map(issueKey)), issues };
}

function emptyStats(): SolutionStats {
  return { mandatoryMissing: 0, mandatoryMissingMinutes: 0, bureauMorningMissing: 0, aedChangedMinutes: 0, cpeAddedMinutes: 0, cpeAddedMissions: 0, secondaryMissing: 0, permsByPerson: {}, transitions: 0 };
}

function permsByPerson(plan: Plan): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of plan.cells) {
    if (c.dark) continue;
    const col = plan.columns.find((x) => x.id === c.col);
    if (!col?.personId) continue;
    const roles = parseLabel(paraText(missionParas(c))).roles;
    if (roles.includes('PERM')) out[col.personId] = (out[col.personId] ?? 0) + 1;
    else out[col.personId] = out[col.personId] ?? 0;
  }
  return out;
}

export function referenceSolution(input: GenerateInput, _ctx: DayContext, refIssues: ReturnType<typeof validatePlan>): Solution {
  const plan = structuredClone(input.base);
  return {
    id: 'REF',
    profile: 'REF',
    mode: 'normal',
    plan,
    deficits: [],
    issues: refIssues.map((i) => ({ ...i, inReference: true, severity: i.severity === 'error' ? 'info' : i.severity, message: `Écart modèle / règles : ${i.message}` })),
    changes: [],
    stats: { ...emptyStats(), permsByPerson: permsByPerson(plan) },
    status: 'reference',
    statusDetail: 'Planning habituel restitué sans optimisation (aucun événement).',
    concessions: [],
  };
}

function solutionFrom(
  id: string,
  profile: 'A' | 'B',
  mode: Mode,
  ctx: DayContext,
  build: MilpBuild,
  res: LexResult,
  refKeys: Set<string>,
  accepted: Set<string>,
): Solution {
  const missions: Mission[] = [...ctx.missions, ...build.extraMissions];
  const unmetIds = new Set<string>();
  const mandatoryUnmet = new Set<string>();
  for (const [mid, v] of build.unmet) {
    if ((res.values[v] ?? 0) > 0.5) {
      unmetIds.add(mid);
      if (v.startsWith('u')) mandatoryUnmet.add(mid);
    }
  }
  const { plan, deficits } = assemblePlan({ ctx, assignment: res.assignment, missions, unmetMissionIds: unmetIds, mandatoryUnmet });
  const issues = validatePlan({ plan, ctx, deficits, mode, referenceKeys: refKeys, acceptedKeys: accepted });
  const diff = compareByMinute(ctx, plan, missions);
  // explication attachée aux cases modifiées
  for (const ch of diff.changes) {
    const col = plan.columns.find((c) => c.personId === ch.person);
    const cell = col && plan.cells.find((c) => c.col === col.id && c.start <= ch.start && c.end >= ch.end);
    if (cell && !cell.reason) cell.reason = ch.reason;
  }
  const mandatory = deficits.filter((d) => d.mandatory);
  const stats: SolutionStats = {
    mandatoryMissing: mandatory.length,
    mandatoryMissingMinutes: mandatory.reduce((s, d) => s + d.end - d.start, 0),
    bureauMorningMissing: Math.round(res.objectiveValues.bureau ?? 0),
    aedChangedMinutes: diff.stats.aedChangedMinutes,
    cpeAddedMinutes: diff.stats.cpeAddedMinutes,
    cpeAddedMissions: diff.stats.cpeAddedMissions,
    secondaryMissing: deficits.filter((d) => !d.mandatory).length,
    permsByPerson: permsByPerson(plan),
    transitions: 0,
  };
  const blocking = blockingIssues(issues);
  let status: Solution['status'] = res.status === 'optimal' ? 'optimal' : 'feasible';
  let detail = res.detail;
  if (blocking.length) {
    status = 'error';
    detail = `Résultat rejeté par la vérification indépendante (${blocking.length} anomalie(s)).`;
  }
  return { id, profile, mode, plan, deficits, issues, changes: diff.changes, stats, status, statusDetail: detail, concessions: [] };
}

function signature(res: LexResult): string {
  return res.assignment.map(([p, m]) => `${p}|${m}`).sort().join(';');
}

export interface GenerateOptions {
  onProgress?: (p: GenerateProgress) => void;
  now?: () => number;
}

export function generate(input: GenerateInput, highs: HighsLike, opts: GenerateOptions = {}): GenerateResult {
  const now = opts.now ?? (() => Date.now());
  const t0 = now();
  const notes: string[] = [];
  opts.onProgress?.({ stage: 'Préparation du contexte' });
  const ref = referenceKeys(input);
  const ctx = buildContext({ base: input.base, people: input.people, date: input.date, events: input.events, settings: input.settings, previousDeficits: input.previousDeficits, protect: input.protect });
  const accepted = new Set(input.acceptedKeys ?? []);
  const errors = ctx.conflicts.filter((c) => c.severity === 'error');
  if (errors.length) {
    return { blocked: true, conflicts: ctx.conflicts, solutions: [], extreme: [], referenceIssues: ref.issues, notes, elapsedMs: now() - t0 };
  }
  const hasLocks = input.base.cells.some((c) => c.locked);
  if (ctx.effectiveEvents === 0 && ctx.regenerateFrom === null && !hasLocks && !(input.previousDeficits?.length)) {
    return { blocked: false, conflicts: ctx.conflicts, solutions: [referenceSolution(input, ctx, ref.issues)], extreme: [], referenceIssues: ref.issues, notes: ['Aucun événement : planning habituel restitué à l’identique.'], elapsedMs: now() - t0 };
  }

  const st = input.settings;
  const total = st.solverTimeoutTotal;
  const perProfile = Math.min(st.solverTimeoutProfile, total / 2);
  const run = (profile: 'A' | 'B', mode: Mode, build: MilpBuild, budget: number, model = build.model) =>
    solveLex(highs, build, PROFILE_ORDER[profile], {
      budgetSec: budget,
      now,
      onLevel: (_k, i, n) => opts.onProgress?.({ stage: `Profil ${profile} (${mode === 'normal' ? 'normal' : 'extrême'})`, profile, mode, level: i + 1, levels: n }),
    }, model);

  opts.onProgress?.({ stage: 'Construction du modèle' });
  const normal = buildMilp(ctx, 'normal');
  const resA = run('A', 'normal', normal, perProfile);
  let resB = run('B', 'normal', normal, perProfile);
  const solutions: Solution[] = [];
  if (!resA.ok && !resB.ok) {
    notes.push(`Aucune solution en mode normal : ${resA.detail}`);
  }
  if (resA.ok && resB.ok && signature(resA) === signature(resB)) {
    // alternative distincte à couverture égale (coupe no-good)
    const m = normal.model.clone();
    noGoodCut(m, normal, resA.assignment);
    m.add(normal.objectives.bureau, '<=', Math.round(resA.objectiveValues.bureau ?? 0) + 1e-6, 'eqb');
    m.add(normal.objectives.unmetCount, '<=', Math.round(resA.objectiveValues.unmetCount ?? 0) + 1e-6, 'equ');
    m.add(normal.objectives.unmetMinutes, '<=', Math.round(resA.objectiveValues.unmetMinutes ?? 0) + 1e-6, 'eqm');
    const alt = run('B', 'normal', normal, Math.max(2, Math.min(perProfile, total - (now() - t0) / 1000)), m);
    if (alt.ok && signature(alt) !== signature(resA)) {
      resB = alt;
      notes.push('Les deux profils menaient au même planning : B est une alternative distincte à couverture égale.');
    } else {
      notes.push('Aucune alternative distincte à couverture égale : une seule proposition.');
      resB = { ...resB, ok: false };
    }
  }
  if (resA.ok) solutions.push(solutionFrom('A', 'A', 'normal', ctx, normal, resA, ref.keys, accepted));
  if (resB.ok) solutions.push(solutionFrom('B', 'B', 'normal', ctx, normal, resB, ref.keys, accepted));

  // mode extrême si déficit obligatoire
  const extreme: Solution[] = [];
  const deficit = solutions.some((s) => s.stats.mandatoryMissing > 0) || solutions.length === 0;
  const remaining = total - (now() - t0) / 1000;
  if (deficit && remaining > 1) {
    opts.onProgress?.({ stage: 'Mode extrême' });
    const ext = buildMilp(ctx, 'extreme');
    const resX = run('A', 'extreme', ext, Math.min(perProfile, remaining));
    if (resX.ok) {
      const sx = solutionFrom('X', 'A', 'extreme', ctx, ext, resX, ref.keys, accepted);
      const bestNormal = Math.min(...solutions.map((s) => s.stats.mandatoryMissing), Infinity);
      if (sx.stats.mandatoryMissing < bestNormal) {
        sx.concessions = concessionsOf(sx, ctx);
        extreme.push(sx);
        notes.push(`Le mode extrême réduit les postes manquants (${bestNormal === Infinity ? '—' : bestNormal} → ${sx.stats.mandatoryMissing}) : concessions à confirmer.`);
      } else notes.push('Le mode extrême ne réduit pas les postes manquants.');
    }
  }
  // un résultat rejeté par la vérification n'est jamais proposé
  const valid = solutions.filter((s) => s.status !== 'error');
  for (const s of solutions.filter((x) => x.status === 'error')) notes.push(`Profil ${s.profile} : ${s.statusDetail} ${blockingIssues(s.issues).map((i) => i.message).join(' ')}`);
  return { blocked: false, conflicts: ctx.conflicts, solutions: valid, extreme: extreme.filter((s) => s.status !== 'error'), referenceIssues: ref.issues, notes, elapsedMs: now() - t0 };
}

function concessionsOf(s: Solution, ctx: DayContext): string[] {
  const out: string[] = [];
  const cpe = ctx.persons.find((p) => p.kind === 'cpe');
  if (cpe && (s.stats.permsByPerson[cpe.id] ?? 0) > 0) out.push(`Permanence(s) assurée(s) par la CPE : ${s.stats.permsByPerson[cpe.id]}.`);
  for (const [pid, n] of Object.entries(s.stats.permsByPerson)) {
    if (n > ctx.settings.permMaxNormal && pid !== cpe?.id) out.push(`${ctx.persons.find((p) => p.id === pid)?.name ?? pid} : ${n} permanences (mode extrême).`);
  }
  if (s.stats.cpeAddedMissions > ctx.settings.cpeMaxExtra) out.push(`CPE : ${s.stats.cpeAddedMissions} missions ajoutées (seuil ${ctx.settings.cpeMaxExtra} dépassé).`);
  if (s.deficits.some((d) => !d.mandatory && d.roles.includes('BUS') && d.start >= 17 * 60)) out.push('Un seul bus à 17h05 (bus réduit, accord requis).');
  return out;
}

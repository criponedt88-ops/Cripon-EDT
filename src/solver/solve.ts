/** Résolution lexicographique : un objectif après l'autre, chaque optimum devenant une contrainte. */
import { evalTerms, type LpModel, type Term } from './lp';
import type { MilpBuild, ObjectiveKey } from './model';

export interface HighsLike {
  solve(lp: string, options?: any): { Status: string; ObjectiveValue: number; Columns: Record<string, unknown> };
}

export interface LexResult {
  ok: boolean;
  status: 'optimal' | 'feasible' | 'infeasible' | 'timeout' | 'error';
  detail: string;
  values: Record<string, number>;
  objectiveValues: Partial<Record<ObjectiveKey, number>>;
  /** Paires [personId, missionId] retenues */
  assignment: [string, string][];
  elapsedMs: number;
}

export interface LexOptions {
  /** Budget total en secondes pour ce profil */
  budgetSec: number;
  now?: () => number;
  onLevel?: (key: ObjectiveKey, index: number, total: number) => void;
}

function readValues(cols: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(cols)) out[k] = (v as { Primal?: number }).Primal ?? 0;
  return out;
}

export function solveLex(highs: HighsLike, build: MilpBuild, order: ObjectiveKey[], opts: LexOptions, startModel?: LpModel): LexResult {
  const now = opts.now ?? (() => Date.now());
  const t0 = now();
  const model = (startModel ?? build.model).clone();
  let values: Record<string, number> | null = null;
  let anyTimeout = false;
  const objectiveValues: Partial<Record<ObjectiveKey, number>> = {};
  for (let i = 0; i < order.length; i++) {
    const key = order[i];
    const terms: Term[] = build.objectives[key];
    opts.onLevel?.(key, i, order.length);
    if (terms.length === 0 && values) {
      objectiveValues[key] = 0;
      continue;
    }
    const elapsed = (now() - t0) / 1000;
    const remaining = Math.max(0.5, opts.budgetSec - elapsed);
    const levelsLeft = order.length - i;
    const limit = Math.max(0.5, remaining / Math.max(1, Math.min(levelsLeft, 3)));
    let res;
    try {
      res = highs.solve(model.toLP(terms), { output_flag: false, time_limit: limit, mip_rel_gap: 0, presolve: 'on' });
    } catch (e) {
      if (values) break;
      return { ok: false, status: 'error', detail: `Erreur du solveur : ${(e as Error).message}`, values: {}, objectiveValues, assignment: [], elapsedMs: now() - t0 };
    }
    const status = res.Status;
    const hasSol = status === 'Optimal' || ((status === 'Time limit reached' || status === 'Iteration limit reached') && Object.keys(res.Columns ?? {}).length > 0 && Number.isFinite(res.ObjectiveValue));
    if (!hasSol) {
      if (status === 'Time limit reached') anyTimeout = true;
      if (values) break; // on garde le niveau précédent
      if (status === 'Infeasible' || status === 'Primal infeasible or unbounded') {
        return { ok: false, status: 'infeasible', detail: 'Modèle infaisable (contraintes dures contradictoires).', values: {}, objectiveValues, assignment: [], elapsedMs: now() - t0 };
      }
      return { ok: false, status: anyTimeout ? 'timeout' : 'error', detail: `Aucune solution : ${status}`, values: {}, objectiveValues, assignment: [], elapsedMs: now() - t0 };
    }
    if (status !== 'Optimal') anyTimeout = true;
    values = readValues(res.Columns);
    const v = evalTerms(terms, values);
    objectiveValues[key] = Math.round(v * 1000) / 1000;
    // l'optimum de ce niveau devient une borne (valeurs entières, petite tolérance)
    model.add(terms, '<=', Math.round(v) + 1e-6, `lex_${key}_`);
    if ((now() - t0) / 1000 > opts.budgetSec) {
      anyTimeout = true;
      break;
    }
  }
  if (!values) return { ok: false, status: 'error', detail: 'Aucune solution.', values: {}, objectiveValues, assignment: [], elapsedMs: now() - t0 };
  const assignment: [string, string][] = [];
  for (const [name, pair] of build.x) if ((values[name] ?? 0) > 0.5) assignment.push(pair);
  return {
    ok: true,
    status: anyTimeout ? 'feasible' : 'optimal',
    detail: anyTimeout ? 'Meilleure solution trouvée dans le temps imparti (optimalité non prouvée).' : 'Optimum lexicographique prouvé.',
    values,
    objectiveValues,
    assignment,
    elapsedMs: now() - t0,
  };
}

/** Coupe « no-good » : interdit exactement l'affectation donnée. */
export function noGoodCut(model: LpModel, build: MilpBuild, assignment: [string, string][]): void {
  const chosen = new Set(assignment.map(([p, m]) => `${p}|${m}`));
  const terms: Term[] = [];
  for (const [name, [p, m]] of build.x) {
    const v = model.vars.get(name);
    if (v && v.lb === v.ub) continue; // variables fixées : sans effet
    if (chosen.has(`${p}|${m}`)) terms.push({ v: name, c: 1 });
  }
  if (terms.length) model.add(terms, '<=', terms.length - 1, 'nogood');
}

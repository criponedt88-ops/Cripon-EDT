/**
 * Règles propres à l'établissement (consignes de la CPE, décembre 2026) :
 *  - « Tour de cour 1 / 2 » n'existent plus : « Tours des cours ».
 *  - Récréations : toujours 2 tours des cours, dont un « et vigilance toilettes ».
 *  - Midi : toujours 2 tours des cours jusqu'à la mise en rang ; pas d'aide bureau.
 *  - 11h05-11h45 et 12h05-12h10 : ni aide bureau ni gestion des entrées-sorties.
 *  - 11h45-12h05 : toute personne sans poste défini est en aide bureau.
 *  - Pas de « portillon puis bus » à 16h.
 *  - CPE : jamais de passage cantine ; remplace en priorité les portillons, les tours
 *    des cours du midi, le bureau de 11h à 11h45 (jamais un autre créneau de bureau) ;
 *    permanence en dernier recours (mode extrême).
 *  - Repas AED en général de 11h10 à 11h45.
 */
import { autoParas, parseLabel, ROLES, type RoleCode } from './roles';
import { fmtRange, type Minute } from './time';
import type { Para, Plan } from './types';

const hm = (h: number, m = 0): Minute => h * 60 + m;

/** Récréations (tours des cours) */
export const RECREATIONS: [Minute, Minute][] = [
  [hm(9, 55), hm(10, 5)],
  [hm(15, 55), hm(16, 5)],
];
/** Temps du midi : de 12h05 jusqu'à la mise en rang de 13h55 */
export const MIDI: [Minute, Minute] = [hm(12, 5), hm(13, 55)];
/** Plages sans aide bureau ni gestion des entrées-sorties */
export const NO_FILLER: [Minute, Minute][] = [
  [hm(11, 5), hm(11, 45)],
  [hm(12, 5), hm(12, 10)],
];
/** Plage où toute personne sans poste défini est en aide bureau */
export const AIDE_BUREAU_WINDOW: [Minute, Minute] = [hm(11, 45), hm(12, 5)];
/** Seul créneau de bureau confiable à la CPE */
export const CPE_BUREAU_WINDOW: [Minute, Minute] = [hm(11, 0), hm(11, 45)];
/** Repas habituel des AED */
export const AED_MEAL: [Minute, Minute] = [hm(11, 10), hm(11, 45)];
/** Nombre minimal de tours des cours (récréations et midi) */
export const MIN_COURS = 2;

export const COUR_ROLES: RoleCode[] = ['COUR', 'COUR1', 'COUR2', 'TOILETTES'];

/** Mission de « tours des cours » proprement dite (hors portillon / cour côté VS). */
export function isTourDesCours(roles: RoleCode[]): boolean {
  return roles.length > 0 && roles.every((r) => COUR_ROLES.includes(r)) && roles.some((r) => r !== 'TOILETTES');
}

export function within(s: Minute, e: Minute, w: [Minute, Minute]): boolean {
  return s >= w[0] && e <= w[1];
}

export type FillerKind = 'AIDE_BUREAU' | 'GESTION' | 'COUR' | 'COUR_TOILETTES';

/**
 * Libellé de remplissage du temps libre sur [t0, t1[ (déjà découpé aux bornes des plages
 * et des cases), ou null s'il ne faut rien inscrire. `cours` : tours des cours déjà assurés,
 * `toilettes` : dont « et vigilance toilettes ».
 */
export function fillerPolicy(t0: Minute, t1: Minute, other: { aide: number; gestion: number; cours?: number; toilettes?: number }): FillerKind | null {
  const cours = other.cours ?? MIN_COURS;
  const inRecre = RECREATIONS.some((w) => t0 < w[1] && w[0] < t1);
  if (inRecre && cours < MIN_COURS) return (other.toilettes ?? 1) === 0 ? 'COUR_TOILETTES' : 'COUR';
  if (t0 < MIDI[1] && MIDI[0] < t1) return cours < MIN_COURS ? 'COUR' : null; // midi : pas d'aide bureau
  if (NO_FILLER.some((w) => t0 < w[1] && w[0] < t1)) return null;
  if (t0 < AIDE_BUREAU_WINDOW[1] && AIDE_BUREAU_WINDOW[0] < t1) return 'AIDE_BUREAU';
  if (other.aide === 0) return 'AIDE_BUREAU';
  if (other.gestion === 0) return 'GESTION';
  return 'AIDE_BUREAU';
}

export const FILLER_LABEL: Record<FillerKind, string> = {
  AIDE_BUREAU: ROLES.AIDE_BUREAU.canonical,
  GESTION: ROLES.GESTION.canonical,
  COUR: 'Tours des cours',
  COUR_TOILETTES: 'Tours des cours et vigilance toilettes',
};

/** Bornes auxquelles découper le temps libre avant remplissage. */
export const FILLER_CUTS: Minute[] = [...NO_FILLER.flat(), ...AIDE_BUREAU_WINDOW, ...MIDI, ...RECREATIONS.flat()];

/**
 * Mission que la CPE peut reprendre à la place d'un personnel (hors ses propres missions).
 * Retourne le rang de priorité (1 = prioritaire) ou null si interdit.
 */
export function cpePriority(roles: RoleCode[], start: Minute, end: Minute, opts: { permAllowed: boolean }): number | null {
  if (roles.includes('DP') || roles.includes('REFECTOIRE') || roles.includes('REPAS')) return null; // jamais de passage cantine
  if (roles.includes('PERM')) return opts.permAllowed && roles.every((r) => r === 'PERM') ? 5 : null;
  if (roles.includes('BUREAU')) return roles.every((r) => r === 'BUREAU') && within(start, end, CPE_BUREAU_WINDOW) ? 3 : null;
  if (roles.includes('PORTILLON')) return roles.every((r) => r === 'PORTILLON' || r === 'COUR_VS' || r === 'COUR' || r === 'COUR1' || r === 'COUR2') ? 1 : null;
  if (roles.every((r) => [...COUR_ROLES, 'COUR_VS'].includes(r)) && within(start, end, MIDI)) return 2;
  return null;
}

// ---------------------------------------------------------------------------
// Renommage « Tour de cour 1/2 » → « Tours des cours »

// « tour(s) de cour 1 », « surveillance cour 2 », « tours de cours », « cour 1 »…
const COUR_N = /\b(tours?|surveillance)\s+(?:(?:de|des|du)\s+cours?(?:\s*[12])?|cours?\s*[12])\b|\bcour\s*[12]\b/gi;

export function renameCours(text: string): string {
  let out = text.replace(COUR_N, (m: string, w: string | undefined, offset: number) => {
    const base = w && /^surv/i.test(w) ? 'surveillance des cours' : 'tours des cours';
    const startOfText = text.slice(0, offset).trim() === '';
    return startOfText || /^[A-Z]/.test(m) ? base[0].toUpperCase() + base.slice(1) : base;
  });
  // « Tours des cours puis tours des cours » → « Tours des cours »
  out = out.replace(/(tours des cours)\s+puis\s+tours des cours/gi, '$1');
  return out;
}

function paraPlain(p: Para): string {
  return p.runs.map((r) => r.text).join('');
}

export function renameCoursParas(paras: Para[]): Para[] {
  return paras.map((p) => {
    const before = paraPlain(p);
    const after = renameCours(before);
    if (after === before) return p;
    const runs = p.runs.map((r) => ({ ...r, text: renameCours(r.text) }));
    if (runs.map((r) => r.text).join('') === after) return { runs };
    return autoParas(after)[0] ?? { runs: [{ text: after }] };
  });
}

/**
 * Applique les consignes de l'établissement à un modèle (idempotent) :
 * renommage des tours de cour, suppression de « portillon puis bus » à 16h.
 * Retourne les corrections effectuées.
 */
export function applyHouseRules(plan: Plan): { plan: Plan; changes: string[] } {
  const changes: string[] = [];
  const p: Plan = structuredClone(plan);
  let renamed = 0;
  for (const c of p.cells) {
    const paras = renameCoursParas(c.paras);
    if (paras.some((x, i) => x !== c.paras[i])) {
      c.paras = paras;
      renamed++;
    }
    const text = c.paras.map(paraPlain).join('\n');
    const parsed = parseLabel(text);
    if (parsed.sequence && parsed.roles.includes('PORTILLON') && parsed.roles.includes('BUS') && c.start < hm(16, 10) && hm(15, 55) < c.end) {
      const portillonFirst = /portillon[^]*?\bpuis\b[^]*?\bbus\b/i.test(text);
      if (portillonFirst) {
        c.paras = autoParas('Bus');
        changes.push(`« ${text.replace(/\n/g, ' ')} » ${fmtRange(c.start, c.end)} remplacé par « Bus » (pas de portillon puis bus à 16h).`);
      }
    }
  }
  if (renamed) changes.unshift(`${renamed} case(s) : « Tour de cour 1 / 2 » renommé en « Tours des cours ».`);
  return { plan: p, changes };
}

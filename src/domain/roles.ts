import { norm } from './text';
import type { Highlight, Para, Run } from './types';

export const ROLE_CODES = [
  'PERM', 'BUREAU', 'PORTILLON', 'PORTAIL', 'BUS', 'REPAS', 'DP', 'REFECTOIRE',
  'COUR', 'COUR1', 'COUR2', 'COUR_VS', 'TOILETTES', 'RANG', 'RANG_INF', 'RANG_VS',
  'COULOIR', 'COULOIR_A', 'COULOIR_B', 'AIDE_BUREAU', 'GESTION', 'INFOS',
  'FERMETURE', 'OUVERTURE', 'ACCUEIL', 'ORGANISATION',
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export interface RoleDef {
  code: RoleCode;
  label: string;
  /** Libellé canonique écrit dans une case */
  canonical: string;
  /** Mot surligné dans le modèle Word */
  keyword?: string;
  highlight?: Highlight;
  /** Couleur web (section 11) */
  color?: string;
  kind: 'mandatory' | 'secondary' | 'personal' | 'info';
}

export const ROLES: Record<RoleCode, RoleDef> = {
  PERM: { code: 'PERM', label: 'Permanence', canonical: 'Permanence', keyword: 'Permanence', highlight: 'cyan', color: '#9BE6EB', kind: 'mandatory' },
  BUREAU: { code: 'BUREAU', label: 'Bureau', canonical: 'Bureau', keyword: 'Bureau', highlight: 'green', color: '#A7E6AF', kind: 'mandatory' },
  PORTILLON: { code: 'PORTILLON', label: 'Portillon', canonical: 'Portillon', keyword: 'Portillon', highlight: 'magenta', color: '#E8A6E5', kind: 'mandatory' },
  PORTAIL: { code: 'PORTAIL', label: 'Portail', canonical: 'Portail', keyword: 'Portail', highlight: 'magenta', color: '#E8A6E5', kind: 'mandatory' },
  BUS: { code: 'BUS', label: 'Bus', canonical: 'Bus', keyword: 'Bus', highlight: 'lightGray', color: '#C6CBD3', kind: 'mandatory' },
  REPAS: { code: 'REPAS', label: 'Repas', canonical: 'REPAS', keyword: 'REPAS', highlight: 'yellow', color: '#F4E59A', kind: 'personal' },
  DP: { code: 'DP', label: 'Passage DP', canonical: 'Passage DP', keyword: 'Passage DP', highlight: 'red', color: '#F5A5A5', kind: 'mandatory' },
  REFECTOIRE: { code: 'REFECTOIRE', label: 'Surveillance réfectoire', canonical: 'Surveillance réfectoire', keyword: 'Surveillance réfectoire', highlight: 'darkGray', color: '#C6CBD3', kind: 'mandatory' },
  COUR: { code: 'COUR', label: 'Tours des cours', canonical: 'Tours des cours', kind: 'mandatory' },
  // « Tour de cour 1 / 2 » n'existent plus (consigne CPE) : codes conservés pour les anciennes données
  COUR1: { code: 'COUR1', label: 'Tours des cours', canonical: 'Tours des cours', kind: 'mandatory' },
  COUR2: { code: 'COUR2', label: 'Tours des cours', canonical: 'Tours des cours', kind: 'mandatory' },
  COUR_VS: { code: 'COUR_VS', label: 'Cour côté VS', canonical: 'Cour côté VS', kind: 'mandatory' },
  TOILETTES: { code: 'TOILETTES', label: 'Vigilance toilettes', canonical: 'Vigilance aux toilettes', kind: 'mandatory' },
  RANG: { code: 'RANG', label: 'Mise en rang', canonical: 'Mise en rang', kind: 'mandatory' },
  RANG_INF: { code: 'RANG_INF', label: 'Mise en rang côté infirmerie', canonical: 'Mise en rang côté infirmerie', kind: 'mandatory' },
  RANG_VS: { code: 'RANG_VS', label: 'Mise en rang côté VS', canonical: 'Mise en rang côté VS', kind: 'mandatory' },
  COULOIR: { code: 'COULOIR', label: 'Surveillance couloirs', canonical: 'Surveillance couloirs', kind: 'mandatory' },
  COULOIR_A: { code: 'COULOIR_A', label: 'Surveillance couloirs A', canonical: 'Surveillance couloirs A', kind: 'mandatory' },
  COULOIR_B: { code: 'COULOIR_B', label: 'Surveillance couloirs B', canonical: 'Surveillance couloirs B', kind: 'mandatory' },
  AIDE_BUREAU: { code: 'AIDE_BUREAU', label: 'Aide bureau', canonical: 'Aide bureau', kind: 'secondary' },
  GESTION: { code: 'GESTION', label: 'Gestion des entrées et sorties', canonical: 'Gestion des entrées et sorties, gestion des absences', kind: 'secondary' },
  INFOS: { code: 'INFOS', label: 'Prise des informations', canonical: 'Prise des informations', kind: 'info' },
  FERMETURE: { code: 'FERMETURE', label: 'Fermeture des portes', canonical: 'Fermeture des portes', kind: 'mandatory' },
  OUVERTURE: { code: 'OUVERTURE', label: 'Ouverture portes bâtiment', canonical: 'Ouverture portes bâtiment', kind: 'mandatory' },
  ACCUEIL: { code: 'ACCUEIL', label: 'Accueil', canonical: 'Accueil', kind: 'secondary' },
  ORGANISATION: { code: 'ORGANISATION', label: 'Organisation semaine suivante', canonical: 'Organisation semaine suivante', kind: 'secondary' },
};

/** Motifs ordonnés : le premier trouvé à une position donnée l'emporte. */
const PATTERNS: [RegExp, RoleCode][] = [
  [/prise des inf/, 'INFOS'],
  [/aide bureau/, 'AIDE_BUREAU'],
  [/permanence|\bperm\b/, 'PERM'],
  [/bureau/, 'BUREAU'],
  [/ouverture (du |de )?portillon/, 'PORTILLON'],
  [/portillon/, 'PORTILLON'],
  [/portail/, 'PORTAIL'],
  [/\bbus\b/, 'BUS'],
  [/repas|dejeuner/, 'REPAS'],
  [/passage dp|\bdp\b|demi-pension/, 'DP'],
  [/refectoire|cantine/, 'REFECTOIRE'],
  [/couloirs? a\b/, 'COULOIR_A'],
  [/couloirs? b\b/, 'COULOIR_B'],
  [/couloir/, 'COULOIR'],
  [/(mise|mises) (en )?rangs?\b[^,;]*infirmerie/, 'RANG_INF'],
  [/(mise|mises) (en )?rangs?\b[^,;]*\bvs\b/, 'RANG_VS'],
  [/(mise|mises) (en )?rangs?/, 'RANG'],
  // « Tour de cour 1 / 2 » : désormais simples « tours des cours »
  [/(tours?|cours?|surveillance) (de |des |du )?cours? ?[12]\b|\bcour ?[12]\b/, 'COUR'],
  [/cours? (cote |côte )?vs\b/, 'COUR_VS'],
  [/tours? (de |des )?cours?|\bcours?\b/, 'COUR'],
  [/toilettes?/, 'TOILETTES'],
  [/gestion des (entrees|absences)|entrees et sorties/, 'GESTION'],
  [/fermeture/, 'FERMETURE'],
  [/ouverture (des )?portes?/, 'OUVERTURE'],
  [/accueil/, 'ACCUEIL'],
  [/organisation/, 'ORGANISATION'],
];

export interface ParsedLabel {
  /** Rôles de l'alternative principale (premier terme d'un « ou ») */
  roles: RoleCode[];
  /** Alternatives « ou » (choix conditionnel) */
  alternatives: RoleCode[][];
  /** Séquence « puis » */
  sequence: boolean;
  /** « si nécessaire » */
  optional: boolean;
  /** Heures annotées dans le texte (16h20, 17h15…) */
  times: number[];
  /** Le texte ne contient aucun mot connu */
  unknown: boolean;
}

function rolesIn(text: string): RoleCode[] {
  // Repère toutes les occurrences en consommant le texte de gauche à droite.
  const found: { pos: number; code: RoleCode }[] = [];
  let rest = text;
  for (const [re, code] of PATTERNS) {
    const g = new RegExp(re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(rest))) {
      found.push({ pos: m.index, code });
      // masque la zone pour éviter les doubles reconnaissances (« aide bureau » ≠ « bureau »)
      rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
      g.lastIndex = m.index + m[0].length;
    }
  }
  found.sort((a, b) => a.pos - b.pos);
  const out: RoleCode[] = [];
  for (const f of found) if (!out.includes(f.code)) out.push(f.code);
  // « Cour côté VS » reconnu → COUR générique superflu
  if (out.some((c) => c === 'COUR_VS')) {
    const i = out.indexOf('COUR');
    if (i >= 0) out.splice(i, 1);
  }
  return out;
}

export function parseLabel(raw: string): ParsedLabel {
  const t = norm(raw);
  const optional = /si necessaire/.test(t);
  const sequence = /\bpuis\b/.test(t);
  const alts = t.split(/\bou\b/).map((s) => s.trim()).filter(Boolean);
  const alternatives = alts.map(rolesIn).filter((r) => r.length > 0);
  const roles = alternatives[0] ?? [];
  const times: number[] = [];
  const re = /(\d{1,2})\s*h\s*(\d{2})?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) times.push(Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0));
  return { roles, alternatives, sequence, optional, times, unknown: t.length > 0 && roles.length === 0 };
}

export function paraText(paras: Para[]): string {
  return paras.map((p) => p.runs.map((r) => r.text).join('')).join('\n').trim();
}

export function cellRoles(paras: Para[]): RoleCode[] {
  return parseLabel(paraText(paras)).roles;
}

/** Crée des paragraphes à partir d'un texte, en surlignant les mots-clés comme dans les modèles. */
export function autoParas(text: string): Para[] {
  return text.split('\n').map((line) => ({ runs: autoRuns(line) }));
}

const KEYWORD_RE = /(permanence|aide bureau|bureau|portillon|portail|\bbus\b|repas|passage dp|surveillance r[ée]fectoire)/gi;

export function autoRuns(line: string): Run[] {
  const runs: Run[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const re = new RegExp(KEYWORD_RE.source, 'gi');
  while ((m = re.exec(line))) {
    const word = m[0];
    const n = norm(word);
    if (n === 'aide bureau') continue; // pas surligné dans les modèles
    if (m.index > last) runs.push({ text: line.slice(last, m.index) });
    let hl: Highlight | undefined;
    if (n === 'permanence') hl = 'cyan';
    else if (n === 'bureau') hl = 'green';
    else if (n === 'portillon' || n === 'portail') hl = 'magenta';
    else if (n === 'bus') hl = 'lightGray';
    else if (n === 'repas') hl = 'yellow';
    else if (n === 'passage dp') hl = 'red';
    else if (n.startsWith('surveillance')) hl = 'darkGray';
    runs.push({ text: word, highlight: hl ?? null });
    last = m.index + word.length;
  }
  if (last < line.length || runs.length === 0) runs.push({ text: line.slice(last) });
  return runs;
}

/** Couleur web d'un surlignage Word (section 11 + équivalences) */
export const HIGHLIGHT_WEB: Record<string, string> = {
  cyan: '#9BE6EB',
  green: '#A7E6AF',
  magenta: '#E8A6E5',
  yellow: '#F4E59A',
  red: '#F5A5A5',
  darkGray: '#9AA0AA',
  lightGray: '#C6CBD3',
  blue: '#8FB3F0',
  darkBlue: '#6C86C9',
  darkCyan: '#6FB9BE',
  darkGreen: '#7FBF87',
  darkMagenta: '#C08ACF',
  darkRed: '#D98282',
  darkYellow: '#D9C66F',
  black: '#555555',
  white: '#FFFFFF',
};

/** Couleur Word (hex) d'un surlignage pour exports */
export const HIGHLIGHT_HEX: Record<string, string> = {
  cyan: '00FFFF',
  green: '00FF00',
  magenta: 'FF00FF',
  yellow: 'FFFF00',
  red: 'FF0000',
  darkGray: '808080',
  lightGray: 'C0C0C0',
  blue: '0000FF',
  darkBlue: '000080',
  darkCyan: '008080',
  darkGreen: '008000',
  darkMagenta: '800080',
  darkRed: '800000',
  darkYellow: '808000',
  black: '000000',
  white: 'FFFFFF',
};

export function isMandatoryRole(r: RoleCode): boolean {
  return ROLES[r].kind === 'mandatory';
}

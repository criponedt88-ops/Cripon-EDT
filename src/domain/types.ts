import type { Minute, Weekday } from './time';
import type { RoleCode } from './roles';

export const SCHEMA_VERSION = 1;

/** Couleurs de surlignage Word reconnues (w:highlight) */
export type Highlight =
  | 'green' | 'cyan' | 'magenta' | 'yellow' | 'red' | 'darkGray' | 'lightGray'
  | 'blue' | 'darkBlue' | 'darkCyan' | 'darkGreen' | 'darkMagenta' | 'darkRed'
  | 'darkYellow' | 'black' | 'white';

/** Fragment de texte conservé tel quel depuis le Word (run). */
export interface Run {
  text: string;
  highlight?: Highlight | null;
  /** Trame de caractère (w:shd sur le run), hexadécimal sans # */
  shade?: string | null;
  bold?: boolean;
  italic?: boolean;
}

export interface Para {
  runs: Run[];
}

export interface GridRow {
  id: string;
  /** Libellé exact affiché dans la colonne horaires */
  label: string;
  /** Plage effective [start, end[ après normalisation */
  start: Minute;
  end: Minute;
  /** Plusieurs lignes peuvent partager une cellule horaire fusionnée (jeudi 12h10-12h45) */
  labelGroup?: string;
  /** Borne proposée par l'import, à confirmer */
  proposed?: boolean;
  note?: string;
}

export type ColumnKind = 'aed' | 'cpe' | 'extra';

export interface GridColumn {
  id: string;
  /** En-tête exact ("CAMILLE/ BASTIEN", "" pour la CPE) */
  header: string;
  kind: ColumnKind;
  personId: string | null;
  /** Colonne commune (mercredi) : identités possibles */
  candidates?: string[];
  /** Colonne renommée pour un remplaçant : personne absente remplacée */
  replaces?: string;
}

export type CellOrigin = 'reference' | 'solver' | 'manual' | 'filler' | 'past';

export interface GridCell {
  id: string;
  col: string;
  start: Minute;
  end: Minute;
  paras: Para[];
  /** Cellule sombre = indisponibilité / hors service */
  dark?: boolean;
  /** Verrouillée (validée par la CPE) */
  locked?: boolean;
  /** Modification non validée : contour ambre + bouton OK */
  pending?: boolean;
  origin?: CellOrigin;
  /** Mission(s) du modèle reprise(s) par cette case */
  missionIds?: string[];
  /** Explication du changement */
  reason?: string;
}

/** Planning affichable (modèle de référence ou journée) */
export interface Plan {
  title: string;
  weekday: Weekday;
  columns: GridColumn[];
  rows: GridRow[];
  cells: GridCell[];
  notes: string[];
}

export interface DayHours {
  start: Minute;
  /** Fin théorique de service */
  end: Minute;
  /** Fin de mission si différente (ex. « Portail 17h15 ») */
  missionEnd?: Minute;
}

export interface Person {
  id: string;
  name: string;
  aliases: string[];
  kind: 'aed' | 'cpe';
  active: boolean;
  hours: Partial<Record<Weekday, DayHours | null>>;
  /** Restrictions libres (ex. pas de permanence) */
  restrictions?: { noRoles?: RoleCode[] };
}

export interface TemplateIssue {
  level: 'error' | 'warning' | 'info';
  message: string;
  cellId?: string;
  rowId?: string;
}

export interface DayTemplate {
  schemaVersion: number;
  weekday: Weekday;
  plan: Plan;
  /** Notes informatives (principale adjointe…) séparées des missions */
  infoNotes: string[];
  source: { fileName: string | null; importedAt: string };
  issues: TemplateIssue[];
}

// ---------------------------------------------------------------------------
// Contraintes du jour

export type DayEvent =
  | { id: string; type: 'absence'; person: string; allDay: true; text?: string }
  | { id: string; type: 'absence'; person: string; allDay: false; start: Minute; end: Minute; text?: string }
  | { id: string; type: 'arrival'; person: string; at: Minute; text?: string }
  | { id: string; type: 'departure'; person: string; at: Minute; text?: string }
  | { id: string; type: 'unavailable'; person: string; start: Minute; end: Minute; text?: string }
  | { id: string; type: 'replacement'; for: string; name: string; personId?: string; start?: Minute; end?: Minute; text?: string }
  | { id: string; type: 'addPerson'; name: string; personId?: string; start: Minute; end: Minute; text?: string }
  | { id: string; type: 'forceRole'; person: string; role: RoleCode; start: Minute; end: Minute; suggestion?: boolean; text?: string }
  | { id: string; type: 'forbidRole'; person: string; role: RoleCode; text?: string }
  | { id: string; type: 'cpeAbsent'; text?: string }
  | { id: string; type: 'mealMove'; person: string; text?: string }
  | { id: string; type: 'regenerateFrom'; at: Minute; text?: string }
  | { id: string; type: 'identity'; person: string; text?: string };

export type DayEventType = DayEvent['type'];

export interface ParseProblem {
  kind: 'unknown-word' | 'unknown-person' | 'ambiguous-person' | 'ambiguous' | 'missing-time' | 'unknown-role';
  text: string;
  message: string;
  choices?: { label: string; value: string }[];
  /** Exclusion explicite par l'utilisateur */
  excluded?: boolean;
}

// ---------------------------------------------------------------------------
// Règles et arbitrages (section 07)

export interface RuleSettings {
  permMaxNormal: number;
  permMaxExtreme: number;
  cpeMaxExtra: number;
  cpePauseMinutes: number;
  minMealMinutes: number;
  /** Repas 25 min : alerte (arbitrage exigé) ou accepté comme exception */
  meal25: 'alerte' | 'accepte';
  vendrediRangs: 'conserver' | 'forcer2';
  vendrediBus16: number;
  mercrediBascule: Minute;
  /** Écart (min) en dessous duquel deux permanences sont successives */
  consecutiveGap: number;
  solverTimeoutProfile: number;
  solverTimeoutTotal: number;
  showAPourvoir: boolean;
  fillFreeTime: boolean;
}

export const DEFAULT_RULES: RuleSettings = {
  permMaxNormal: 3,
  permMaxExtreme: 4,
  cpeMaxExtra: 2,
  cpePauseMinutes: 30,
  minMealMinutes: 30,
  meal25: 'alerte',
  vendrediRangs: 'conserver',
  vendrediBus16: 2,
  mercrediBascule: 12 * 60 + 15,
  consecutiveGap: 20,
  solverTimeoutProfile: 15,
  solverTimeoutTotal: 60,
  showAPourvoir: true,
  fillFreeTime: true,
};

// ---------------------------------------------------------------------------
// Résultats

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  ruleId: string;
  severity: Severity;
  start: Minute;
  end: Minute;
  persons: string[];
  missionId?: string;
  message: string;
  /** Écart déjà présent dans le modèle (exception conservée) */
  inReference?: boolean;
  /** Exception validée explicitement */
  accepted?: boolean;
}

export interface Deficit {
  missionId: string;
  label: string;
  roles: RoleCode[];
  start: Minute;
  end: Minute;
  mandatory: boolean;
  /** Suppression secondaire proposée (à confirmer) */
  suppression?: boolean;
  confirmed?: boolean;
}

export interface Change {
  person: string;
  start: Minute;
  end: Minute;
  before: string;
  after: string;
  reason: string;
  cascade: boolean;
}

export interface SolutionStats {
  mandatoryMissing: number;
  mandatoryMissingMinutes: number;
  bureauMorningMissing: number;
  aedChangedMinutes: number;
  cpeAddedMinutes: number;
  cpeAddedMissions: number;
  secondaryMissing: number;
  permsByPerson: Record<string, number>;
  transitions: number;
}

export type SolverStatus = 'optimal' | 'feasible' | 'reference' | 'infeasible' | 'timeout' | 'error' | 'cancelled';

export interface Solution {
  id: string;
  profile: 'A' | 'B' | 'REF' | 'MANUAL';
  mode: 'normal' | 'extreme';
  plan: Plan;
  deficits: Deficit[];
  issues: Issue[];
  changes: Change[];
  stats: SolutionStats;
  status: SolverStatus;
  statusDetail: string;
  concessions: string[];
  /** Identique à une autre solution */
  duplicateOf?: string;
}

export interface DayVersion {
  id: string;
  schemaVersion: number;
  date: string;
  yearId: string;
  weekday: Weekday;
  templateVersionId: string | null;
  people: Person[];
  plan: Plan;
  constraintsText: string;
  events: DayEvent[];
  status: 'brouillon' | 'valide';
  deficits: Deficit[];
  exceptions: { ruleId: string; message: string; motif: string; start: Minute }[];
  solverStatus: SolverStatus | null;
  profile: Solution['profile'] | null;
  createdAt: string;
  parentVersionId: string | null;
  label: string;
}

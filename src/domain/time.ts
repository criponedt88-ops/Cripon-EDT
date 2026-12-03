/** Minutes entières depuis minuit. Plages [début, fin[. */
export type Minute = number;

export const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const WEEKDAY_LABEL: Record<Weekday, string> = {
  lundi: 'Lundi',
  mardi: 'Mardi',
  mercredi: 'Mercredi',
  jeudi: 'Jeudi',
  vendredi: 'Vendredi',
};

export function hm(h: number, m = 0): Minute {
  return h * 60 + m;
}

/** 455 -> "7h35" (format des modèles Word) */
export function fmt(min: Minute): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h${m.toString().padStart(2, '0')}`;
}

/** 455 -> "07:35" */
export function fmtColon(min: Minute): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

export function fmtRange(start: Minute, end: Minute): string {
  return `${fmt(start)}-${fmt(end)}`;
}

/**
 * Lit une heure isolée : "7h30", "7 h 30", "07:30", "14h", "14 h", "midi", "8h17".
 * Renvoie null si le texte n'est pas une heure.
 */
export function parseTime(raw: string): Minute | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (s === 'midi') return hm(12);
  if (s === 'minuit') return 0;
  const m = /^(\d{1,2})(?:h|:|heures?)(\d{2})?$/.exec(s) ?? /^(\d{1,2})h?$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = m[2] ? Number(m[2]) : 0;
  if (h > 23 || mm > 59) return null;
  return hm(h, mm);
}

/** "7h30-7h40" -> [450, 460] ; tolère espaces et tirets variés. */
export function parseRange(raw: string): [Minute, Minute] | null {
  const parts = raw
    .replace(/[–—]/g, '-')
    .split('-')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  const a = parseTime(parts[0]);
  const b = parseTime(parts[1]);
  if (a === null || b === null) return null;
  return [a, b];
}

/** Toutes les heures trouvées dans un texte libre ("Aide bureau 16h20" -> [980]). */
export function findTimes(text: string): Minute[] {
  const out: Minute[] = [];
  const re = /(\d{1,2})\s*h\s*(\d{2})?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const h = Number(m[1]);
    const mm = m[2] ? Number(m[2]) : 0;
    if (h <= 23 && mm <= 59) out.push(hm(h, mm));
  }
  return out;
}

export function overlaps(a0: Minute, a1: Minute, b0: Minute, b1: Minute): boolean {
  return a0 < b1 && b0 < a1;
}

export function covers(outer0: Minute, outer1: Minute, inner0: Minute, inner1: Minute): boolean {
  return outer0 <= inner0 && inner1 <= outer1;
}

/** Date ISO YYYY-MM-DD dans le fuseau Europe/Paris. */
export function todayParis(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('fr-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts; // fr-CA => YYYY-MM-DD
}

/** Jour de semaine d'une date ISO (null le week-end). */
export function weekdayOf(isoDate: string): Weekday | null {
  const [y, m, d] = isoDate.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day >= 1 && day <= 5 ? WEEKDAYS[day - 1] : null;
}

const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

/** "2026-12-03" -> "Jeudi 3 décembre 2026" */
export function longDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const wd = weekdayOf(isoDate);
  const dayName = wd
    ? WEEKDAY_LABEL[wd]
    : ['Dimanche', '', '', '', '', '', 'Samedi'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dayName} ${d} ${MONTHS[m - 1]} ${y}`;
}

/** Prochaine date (incluse) correspondant à un jour de semaine, à partir d'une date ISO. */
export function nextDateFor(weekday: Weekday, fromIso: string): string {
  const [y, m, d] = fromIso.split('-').map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  for (let i = 0; i < 7; i++) {
    const dt = new Date(base.getTime() + i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    if (weekdayOf(iso) === weekday) return iso;
  }
  return fromIso;
}

/** Année scolaire d'une date : sept→août. "2026-12-03" -> "2026-2027" */
export function schoolYearOf(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number);
  return m >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

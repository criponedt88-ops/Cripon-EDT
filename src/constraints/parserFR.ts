/**
 * Interpréteur français local et déterministe (section 12).
 * Aucun appel externe. Ne devine jamais un nom, un horaire ou un poste inconnu :
 * les ambiguïtés sont renvoyées comme problèmes à trancher dans la popup.
 */
import { parseLabel, type RoleCode } from '../domain/roles';
import { norm, uid } from '../domain/text';
import { type Minute } from '../domain/time';
import type { DayEvent, ParseProblem, Person, Plan } from '../domain/types';

export interface ParseContext {
  people: Person[];
  /** Planning du jour (pour « le matin » = bureau du modèle, colonne commune) */
  plan?: Plan;
}

export interface ParsedSentence {
  text: string;
  events: DayEvent[];
  problems: ParseProblem[];
}

export interface ParseResult {
  sentences: ParsedSentence[];
  events: DayEvent[];
  problems: ParseProblem[];
}

const STOP = new Set(
  (
    "le la les l de du des d a au aux et ou en est sont sera seront etre il elle ils elles lui leur son sa ses se s y ce c cette ces cet un une " +
    'pour par avec sans ne n pas plus que qu qui quand si on nous vous me m te t mon ma mes ton ta tes aujourd hui aujourdhui journee toute tout tous toutes ' +
    'matin matinee apres-midi apresmidi midi soir demain jour h heure heures min mn minute minutes vers environ jusqu jusque entre avant puis aussi mais donc car alors ' +
    'absent absente absents absentes malade malades conge conges formation arret maladie excuse excusee arrive arrivera arrivee arriver retard part partira partir depart ' +
    'quitte quittera va ira s en indisponible indisponibles disponible dispo rdv rendez-vous rendez vous reunion remplace remplacera remplacee remplace remplacant remplacante ' +
    'remplacement remplacer ajouter ajoute ajout renfort vient viendra aider aide fait fera faire assure assurera assurer prend prendra prendre reste restera rester tient ' +
    'tiendra tenir garde garder poste postes deplacer deplace deplacement decaler decale repas autoriser autorise autorisee peut pourra peuvent regenerer regeneration ' +
    'reprise reprendre depuis c present presente presents travaille travaillera la-bas ici cpe principale adjointe semaine prochaine fin debut service mission missions ' +
    'permanence permanences perm bureau portillon portail bus dp passage refectoire cantine cour cours tour tours toilettes vigilance rang rangs mise mises couloir couloirs ' +
    'gestion entrees sorties absences accueil fermeture ouverture portes porte infirmerie vs cote batiment surveillance ' +
    'lundi mardi mercredi jeudi vendredi premiere premier derniere dernier toujours jamais encore deja seulement uniquement egalement exceptionnellement normalement'
  ).split(/\s+/),
);

const ROLE_WORD = /\b(permanence|perm|bureau|portillon|portail|bus|dp|passage dp|refectoire|cantine|cour|tours? de cour|toilettes|rang|couloir|gestion|accueil|fermeture|ouverture|aide bureau)\b/;

interface Token {
  raw: string;
  n: string;
}

/** Normalise les écritures d'heures : « 14 h 20 », « 14:20 », « midi », « 8 heures ». */
export function normalizeHours(s: string): string {
  return s
    .replace(/(\d{1,2})\s*(?:h|H|heures?)(?:\s*(\d{2})(?!\d))?/g, (_m, h: string, mm?: string) => `${Number(h)}h${mm ?? ''}`)
    .replace(/(\d{1,2}):(\d{2})/g, (_m, h: string, mm: string) => `${Number(h)}h${mm}`)
    .replace(/\bmidi\b(?!\s*et)/gi, '12h')
    .replace(/\bminuit\b/gi, '0h');
}

function toMin(tok: string): Minute | null {
  const m = /^(\d{1,2})h(\d{2})?$/.exec(tok);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = m[2] ? Number(m[2]) : 0;
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

function tokenize(s: string): Token[] {
  return s
    .split(/[\s,!?()«»"]+/)
    .filter(Boolean)
    .flatMap((w) => {
      // l'absent, d'Alex, qu'il -> l + absent
      const parts = w.split(/['’]/).filter(Boolean);
      return parts.length > 1 ? parts : [w];
    })
    .map((raw) => ({ raw, n: norm(raw) }));
}

interface PersonHit {
  person: Person;
  index: number;
  length: number;
}

function personHits(tokens: Token[], people: Person[]): { hits: PersonHit[]; problems: ParseProblem[]; consumed: Set<number> } {
  const hits: PersonHit[] = [];
  const problems: ParseProblem[] = [];
  const consumed = new Set<number>();
  const names = people.flatMap((p) => [p.name, ...p.aliases].filter(Boolean).map((a) => ({ p, words: norm(a).split(' ') })));
  names.sort((a, b) => b.words.length - a.words.length);
  for (let i = 0; i < tokens.length; i++) {
    if (consumed.has(i)) continue;
    for (const nm of names) {
      const len = nm.words.length;
      if (i + len > tokens.length) continue;
      let ok = true;
      for (let k = 0; k < len; k++) if (tokens[i + k].n !== nm.words[k]) ok = false;
      if (ok) {
        // « la CPE » : alias multi-mots
        hits.push({ person: nm.p, index: i, length: len });
        for (let k = 0; k < len; k++) consumed.add(i + k);
        break;
      }
    }
  }
  // mots proches d'un nom connu sans correspondance exacte : ambiguïté (jamais deviner)
  for (let i = 0; i < tokens.length; i++) {
    if (consumed.has(i)) continue;
    const t = tokens[i];
    if (t.n.length < 3 || STOP.has(t.n) || /\d/.test(t.n)) continue;
    const close = people.filter((p) => [p.name, ...p.aliases].some((a) => {
      const an = norm(a);
      return an !== t.n && (an.startsWith(t.n) || t.n.startsWith(an) || lev(an, t.n) === 1);
    }));
    if (close.length) {
      problems.push({
        kind: 'ambiguous-person',
        text: t.raw,
        message: `« ${t.raw} » : personne ambiguë. Préciser : ${close.map((p) => p.name).join(' ou ')} ?`,
        choices: close.map((p) => ({ label: p.name, value: p.id })),
      });
      consumed.add(i);
    }
  }
  return { hits, problems, consumed };
}

function lev(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

interface TimeInfo {
  range?: [Minute, Minute];
  at?: Minute;
  until?: Minute;
  from?: Minute;
  period?: 'matin' | 'apres-midi' | 'journee';
  relativeMinutes?: number;
}

function timesOf(n: string): TimeInfo {
  const info: TimeInfo = {};
  const T = '(\\d{1,2}h\\d{0,2})';
  let m = new RegExp(`(?:de|entre)\\s+${T}\\s+(?:a|et|-|jusqu a)\\s+${T}`).exec(n) ?? new RegExp(`${T}\\s*-\\s*${T}`).exec(n);
  if (m) {
    const a = toMin(m[1]);
    const b = toMin(m[2]);
    if (a !== null && b !== null && b > a) info.range = [a, b];
  }
  m = new RegExp(`jusqu\\s*a\\s+${T}`).exec(n);
  if (m && !info.range) info.until = toMin(m[1]) ?? undefined;
  m = new RegExp(`(?:a partir de|des|depuis)\\s+${T}`).exec(n);
  if (m && !info.range) info.from = toMin(m[1]) ?? undefined;
  m = new RegExp(`(?:^|\\s)(?:a|vers|pour)\\s+${T}`).exec(n);
  if (m && !info.range) info.at = toMin(m[1]) ?? undefined;
  if (!info.at && !info.range && !info.until && !info.from) {
    const lone = new RegExp(`(?:^|\\s)${T}(?:\\s|$)`).exec(n);
    if (lone) info.at = toMin(lone[1]) ?? undefined;
  }
  m = /(\d{1,3})\s*(?:min|mn|minutes?)\s*(?:de\s+)?retard/.exec(n);
  if (m) info.relativeMinutes = Number(m[1]);
  if (/\bmatin(ee)?\b/.test(n)) info.period = 'matin';
  else if (/\bapres[- ]?midi\b/.test(n)) info.period = 'apres-midi';
  else if (/toute la journee|\bjournee\b/.test(n)) info.period = 'journee';
  return info;
}

const MORNING_END = 12 * 60;
const AFTERNOON_START = 12 * 60;

function morningBureau(plan: Plan | undefined): [Minute, Minute] {
  if (plan) {
    const c = plan.cells.find((x) => !x.dark && /bureau/i.test(x.paras.map((p) => p.runs.map((r) => r.text).join('')).join(' ')) && !/aide bureau/i.test(x.paras.map((p) => p.runs.map((r) => r.text).join('')).join(' ')) && x.start <= 7 * 60 + 45);
    if (c) return [c.start, c.end];
  }
  return [7 * 60 + 40, 11 * 60];
}

function roleOf(n: string): RoleCode | null {
  const parsed = parseLabel(n);
  const r = parsed.roles.filter((x) => x !== 'REPAS');
  return r[0] ?? null;
}

/** Découpe en phrases puis en propositions sur les conjonctions suivies d'un sujet. */
function splitClauses(text: string, people: Person[]): string[] {
  const names = people.flatMap((p) => [p.name, ...p.aliases]).filter(Boolean).map((a) => norm(a));
  const sentences = text.split(/[.;\n]+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) {
    const parts = s.split(/\s*(?:,|\bet\b|\bpuis\b|\bmais\b)\s*/i);
    let cur = '';
    for (const part of parts) {
      const pn = norm(part);
      const startsWithSubject = names.some((nm) => pn === nm || pn.startsWith(nm + ' ')) || /^(la cpe|cpe|\p{Lu})/u.test(part.trim()) || /^(il|elle)\b/.test(pn);
      if (cur && startsWithSubject) {
        out.push(cur);
        cur = part;
      } else cur = cur ? `${cur} et ${part}` : part;
    }
    if (cur) out.push(cur);
  }
  return out;
}

export function parseConstraints(text: string, ctx: ParseContext): ParseResult {
  const sentences: ParsedSentence[] = [];
  const all: DayEvent[] = [];
  const problems: ParseProblem[] = [];
  const clean = normalizeHours(text);
  let lastPerson: Person | null = null;
  const cpe = ctx.people.find((p) => p.kind === 'cpe');
  const people = ctx.people.map((p) => (p.kind === 'cpe' ? { ...p, aliases: [...new Set([...p.aliases, 'cpe', 'la cpe'])] } : p));

  for (const clause of splitClauses(clean, people)) {
    const tokens = tokenize(clause);
    const n = tokens.map((t) => t.n).join(' ');
    const { hits, problems: pp, consumed } = personHits(tokens, people);
    const evs: DayEvent[] = [];
    const probs: ParseProblem[] = [...pp];
    const time = timesOf(n);
    const subject: Person | null = hits[0]?.person ?? (/^(il|elle)\b/.test(n) ? lastPerson : null);

    // noms propres inconnus (majuscule, hors début de phrase)
    const unknownNames: string[] = [];
    tokens.forEach((t, i) => {
      if (consumed.has(i) || STOP.has(t.n) || /\d/.test(t.n)) return;
      if (/^\p{Lu}/u.test(t.raw)) unknownNames.push(t.raw);
    });

    const isReplacement = /\bremplac/.test(n);
    const isAdd = /\b(ajout|ajouter|ajoute|renfort|en plus|vient aider|viendra aider)\b/.test(n);
    const mk = <T extends DayEvent['type']>(type: T, fields: Record<string, unknown>) => ({ id: uid('ev'), type, text: clause, ...fields }) as unknown as DayEvent;

    if (isReplacement) {
      // « X remplace Y », « Y est remplacé(e) par X », « X le/la remplace »
      let replaced: Person | null = null;
      let replacerName: string | null = null;
      let replacer: Person | null = null;
      const passive = /\bremplacee?s?\s+par\b/.test(n);
      if (passive) {
        replaced = hits[0]?.person ?? lastPerson;
        replacer = hits[1]?.person ?? null;
        replacerName = replacer?.name ?? unknownNames[unknownNames.length - 1] ?? null;
      } else {
        const pronoun = /\b(le|la|l)\s+remplac/.test(n);
        if (pronoun) {
          replaced = lastPerson;
          replacer = hits.find((h) => h.person !== lastPerson)?.person ?? null;
          replacerName = replacer?.name ?? unknownNames[0] ?? null;
        } else {
          const idx = tokens.findIndex((t) => t.n.startsWith('remplac'));
          const before = hits.filter((h) => h.index < idx);
          const after = hits.filter((h) => h.index > idx);
          replaced = after[0]?.person ?? null;
          replacer = before[0]?.person ?? null;
          replacerName = replacer?.name ?? unknownNames[0] ?? null;
        }
      }
      if (!replaced) probs.push({ kind: 'ambiguous', text: clause, message: `Remplacement : personne remplacée non identifiée dans « ${clause} ».` });
      else if (!replacerName) probs.push({ kind: 'unknown-person', text: clause, message: `Remplacement de ${replaced.name} : nom du remplaçant non identifié.` });
      else {
        const range = time.range ?? (time.from !== undefined ? ([time.from, 24 * 60] as [Minute, Minute]) : undefined);
        evs.push(mk('replacement', { for: replaced.id, name: replacerName, ...(replacer ? { personId: replacer.id } : {}), ...(range ? { start: range[0], end: range[1] } : {}) }));
        lastPerson = replaced;
      }
    } else if (isAdd && (unknownNames.length || hits.length)) {
      const p = hits[0]?.person;
      const name = p?.name ?? unknownNames[0];
      if (!time.range) probs.push({ kind: 'missing-time', text: clause, message: `Ajout de ${name} : préciser l'horaire (ex. « de 8h à 12h »).` });
      else evs.push(mk('addPerson', { name, ...(p ? { personId: p.id } : {}), start: time.range[0], end: time.range[1] }));
    } else if (/\bcpe\b/.test(n) && /\babsente?\b|\bpas la\b|\bsans cpe\b/.test(n) && (!subject || subject.kind === 'cpe')) {
      evs.push(mk('cpeAbsent', {}));
      if (cpe) lastPerson = cpe;
    } else if (!subject && /\b(a partir de|regenerer|reprise|reprendre)\b/.test(n) && (time.from ?? time.at) !== undefined) {
      evs.push(mk('regenerateFrom', { at: (time.from ?? time.at)! }));
    } else if (subject) {
      lastPerson = subject;
      const pid = subject.id;
      const role = roleOf(tokens.filter((_t, i) => !consumed.has(i)).map((t) => t.n).join(' '));
      if (/\b(absente?s?|malade|conge|formation|arret|ne vient pas|ne sera pas la|pas la|excusee?)\b/.test(n)) {
        if (time.range) evs.push(mk('absence', { person: pid, allDay: false, start: time.range[0], end: time.range[1] }));
        else if (time.until !== undefined) evs.push(mk('arrival', { person: pid, at: time.until }));
        else if (time.from !== undefined) evs.push(mk('departure', { person: pid, at: time.from }));
        else if (time.period === 'matin') {
          evs.push(mk('arrival', { person: pid, at: MORNING_END }));
          probs.push({ kind: 'ambiguous', text: clause, message: `« le matin » interprété comme une arrivée à 12h00 pour ${subject.name} : à confirmer ou corriger.`, choices: [{ label: 'Confirmer', value: 'confirm' }] });
        } else if (time.period === 'apres-midi') {
          evs.push(mk('departure', { person: pid, at: AFTERNOON_START }));
          probs.push({ kind: 'ambiguous', text: clause, message: `« l'après-midi » interprété comme un départ à 12h00 pour ${subject.name} : à confirmer ou corriger.`, choices: [{ label: 'Confirmer', value: 'confirm' }] });
        } else evs.push(mk('absence', { person: pid, allDay: true }));
      } else if (/\b(retard|arrive|arrivera|arrivee)\b/.test(n)) {
        const at = time.at ?? time.until ?? time.from;
        if (at !== undefined) evs.push(mk('arrival', { person: pid, at }));
        else if (time.relativeMinutes !== undefined) {
          const h = subject.hours[ctx.plan?.weekday ?? 'lundi'];
          if (h) evs.push(mk('arrival', { person: pid, at: h.start + time.relativeMinutes }));
          else probs.push({ kind: 'missing-time', text: clause, message: `Retard de ${subject.name} : horaire habituel inconnu, préciser l'heure d'arrivée.` });
        } else probs.push({ kind: 'missing-time', text: clause, message: `Retard de ${subject.name} : préciser l'heure d'arrivée.` });
      } else if (/\b(part|partira|depart|quitte|quittera|s en va|sort|partir)\b/.test(n)) {
        const at = time.at ?? time.from;
        if (at !== undefined) evs.push(mk('departure', { person: pid, at }));
        else probs.push({ kind: 'missing-time', text: clause, message: `Départ de ${subject.name} : préciser l'heure.` });
      } else if (/\b(indisponible|pas disponible|rdv|rendez vous|rendez-vous|reunion|occupee?)\b/.test(n)) {
        if (time.range) evs.push(mk('unavailable', { person: pid, start: time.range[0], end: time.range[1] }));
        else probs.push({ kind: 'missing-time', text: clause, message: `Indisponibilité de ${subject.name} : préciser la plage (ex. « de 10h à 11h »).` });
      } else if (/\brepas\b/.test(n) && /\b(deplac|decal|bouger|autoris)/.test(n)) {
        evs.push(mk('mealMove', { person: pid }));
      } else if (/\b(ne fait pas|ne fera pas|pas de|jamais|sans|ne prend pas|ne doit pas)\b/.test(n) && role) {
        evs.push(mk('forbidRole', { person: pid, role }));
      } else if (role && /\b(fait|fera|assure|assurera|prend|prendra|reste|restera|tient|tiendra|garde|est|sera|au|a la|va)\b/.test(n)) {
        let window: [Minute, Minute] | null = null;
        let suggestion = false;
        if (time.range) window = time.range;
        else if (time.at !== undefined) window = [time.at, time.at + 1];
        else if (time.period === 'matin') {
          window = role === 'BUREAU' ? morningBureau(ctx.plan) : [7 * 60 + 30, MORNING_END];
          suggestion = true;
        } else if (time.period === 'apres-midi') {
          window = [13 * 60 + 30, 18 * 60];
          suggestion = true;
        } else if (time.from !== undefined) window = [time.from, 24 * 60];
        else if (time.until !== undefined) window = [0, time.until];
        if (!window) probs.push({ kind: 'missing-time', text: clause, message: `Affectation de ${subject.name} : préciser l'horaire du poste.` });
        else {
          evs.push(mk('forceRole', { person: pid, role, start: window[0], end: window[1], ...(suggestion ? { suggestion: true } : {}) }));
          if (suggestion) probs.push({ kind: 'ambiguous', text: clause, message: `« ${time.period === 'matin' ? 'le matin' : "l'après-midi"} » interprété selon le modèle : à confirmer.`, choices: [{ label: 'Confirmer', value: 'confirm' }] });
        }
      } else if (/\b(c est|present|presente|travaille|la ce jour)\b/.test(n) && ctx.plan?.columns.some((c) => c.candidates?.includes(pid))) {
        evs.push(mk('identity', { person: pid }));
      } else if (role) {
        probs.push({ kind: 'ambiguous', text: clause, message: `« ${clause} » : action non comprise pour ${subject.name} (affecter, interdire ?).` });
      } else {
        probs.push({ kind: 'ambiguous', text: clause, message: `« ${clause} » : contrainte non comprise.` });
      }
      // un second nom inattendu reste visible
      for (const h of hits.slice(1)) if (!evs.length) probs.push({ kind: 'ambiguous', text: h.person.name, message: `Personne « ${h.person.name} » mentionnée sans action claire.` });
    } else if (ROLE_WORD.test(n) || time.at !== undefined || time.range) {
      probs.push({ kind: 'unknown-person', text: clause, message: `« ${clause} » : personne non identifiée.` });
    } else {
      probs.push({ kind: 'ambiguous', text: clause, message: `« ${clause} » : contrainte non comprise.` });
    }

    // noms propres inconnus hors remplacement/ajout : jamais devinés
    if (!isReplacement && !isAdd) {
      for (const u of unknownNames) {
        if (subject && norm(u) === norm(subject.name)) continue;
        probs.push({ kind: 'unknown-person', text: u, message: `« ${u} » : nom inconnu. Ajouter la personne dans les paramètres ou utiliser « ${u} remplace … » / « ajouter ${u} de … à … ».` });
      }
    }
    // mots inconnus : visibles et bloquants jusqu'à exclusion explicite
    tokens.forEach((t, i) => {
      if (consumed.has(i) || STOP.has(t.n) || /^\d/.test(t.n) || /^\p{Lu}/u.test(t.raw)) return;
      if (/^(\d{1,2}h\d{0,2})$/.test(t.n)) return;
      if (/^remplac|^deplac|^decal|^autoris|^absen|^arriv|^indispo/.test(t.n)) return;
      probs.push({ kind: 'unknown-word', text: t.raw, message: `Mot non compris : « ${t.raw} ».` });
    });
    sentences.push({ text: clause, events: evs, problems: probs });
    all.push(...evs);
    problems.push(...probs);
  }
  return { sentences, events: all, problems };
}

/** Problèmes encore bloquants (non exclus, non confirmés). */
export function blockingProblems(problems: ParseProblem[]): ParseProblem[] {
  return problems.filter((p) => !p.excluded);
}

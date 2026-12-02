/**
 * How much a text is about something: which skills fit a record, and how search ranks what it finds.
 * Both weigh words as the duplicate check does (duplicates.ts): by how rare they are among the records,
 * so what most records say counts for little and what tells them apart counts for much.
 */
import { rarity, textWords } from "./duplicates.ts";

// ---- which skills fit a record ---------------------------------------------------------------

/** What a record is about, for matching skills to it. */
export interface FitRecord {
  title: string;
  body?: string;
  /** The project's name: work in a project about ads is about ads. */
  project?: string;
}

export interface FitSkill {
  name: string;
  title: string | null;
  description: string;
}

/** A skill this close to a record is suggested for it. */
export const SKILL_FIT = 0.25;

/** Words every skill's description uses to say when to read it, which say nothing about the work. */
const SKILL_STOP = new Set(
  "use using used whenever ask say thing want need help work skill read follow person agent creat edit chang make mak add writ call get show run".split(" "),
);

const skillWords = (s: FitSkill) => {
  const out = textWords(`${s.name.replace(/[-_.]/g, " ")} ${s.title ?? ""} ${s.description}`);
  for (const w of SKILL_STOP) out.delete(w);
  return out;
};

/**
 * The skills that fit any of the records, closest first, each with its fit (0 to 1) and the records it
 * fits (their index). Words are weighted by rarity among `among` (the person's records: titles and text)
 * and the title counts twice what the text and the project's name do. The fit is the geometric mean of two
 * things: how much of what the record says the skill says too, and the cosine of the two, so neither a
 * short title sharing one common word nor a long description sharing a handful of them fits by itself.
 * A skill for ad accounts fits "Pull last week's Facebook ad spend", not every record of someone who keeps it.
 */
export function skillsThatFit<S extends FitSkill>(
  skills: S[],
  records: FitRecord[],
  among: { title: string; body?: string }[],
  threshold = SKILL_FIT,
): { skill: S; fit: number; records: number[] }[] {
  if (!skills.length || !records.length) return [];
  const heads = records.map((r) => textWords(r.title));
  const rest = records.map((r) => textWords(`${r.body ?? ""} ${r.project ?? ""}`));
  const weight = rarity([...among.map((r) => textWords(`${r.title} ${r.body ?? ""}`)), ...heads.map((h, i) => new Set([...h, ...rest[i]!]))]);
  const vectors = records.map((_, i) => {
    const v = new Map<string, number>();
    for (const w of rest[i]!) v.set(w, 0.5 * weight(w));
    for (const w of heads[i]!) v.set(w, weight(w));
    return v;
  });
  const square = (v: Iterable<number>) => [...v].reduce((s, x) => s + x * x, 0);
  return skills
    .map((skill) => {
      const v = new Map([...skillWords(skill)].map((w) => [w, weight(w)]));
      const sv = square(v.values());
      const fits = vectors.map((r) => {
        const rr = square(r.values());
        if (!sv || !rr) return 0;
        let dot = 0;
        let covered = 0;
        for (const [w, x] of r) {
          const y = v.get(w);
          if (y) (dot += x * y), (covered += x * x);
        }
        return Math.sqrt((dot / Math.sqrt(sv * rr)) * (covered / rr));
      });
      return { skill, fit: Math.max(0, ...fits), records: fits.flatMap((f, i) => (f >= threshold ? [i] : [])) };
    })
    .filter((s) => s.fit >= threshold)
    .sort((a, b) => b.fit - a.fit);
}

// ---- how search ranks what it finds ----------------------------------------------------------

/** At most this many words of a query are looked for. */
export const SEARCH_TERMS = 12;

/**
 * What search looks for in records, from what was typed: words as the other comparisons see them, so
 * "tests" finds "testing", and a Chinese phrase finds its words in another order. Only the commonest English words, when that's
 * all there is.
 */
export function searchTerms(q: string): string[] {
  const words = [...textWords(q)];
  return (words.length ? words : q.toLowerCase().split(/\s+/).filter(Boolean)).slice(0, SEARCH_TERMS);
}

/** Where each term was found on a record. */
export interface SearchHit {
  /** In the title. */
  title: boolean[];
  /** How many times in the record's text. */
  body: number[];
  /** In what was said on it: notes, results, what a person said. */
  said: boolean[];
}

/** A record found by a query, ranked below this, is left out: it has less than half of what was asked. */
export const SEARCH_MIN = 0.5;
/**
 * A record about the query this much less than the one most about it is left out: where some records have
 * what was asked in their title or say it again and again, the ones that only mention it in passing are
 * the tail nobody reads. Where every match is in passing, they all stay.
 */
export const SEARCH_FLOOR = 0.4;

const CJK_PAIR = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}$/u;

/** How much a term where it was found ranks the record: the title, the text (more the more it says it), what was said. */
const place = (h: SearchHit, t: number) => (h.title[t] ? 1 : h.body[t]! > 0 ? 0.3 + (0.2 * (Math.min(h.body[t]!, 4) - 1)) / 3 : 0.15);
/**
 * How much it says the record is about the term, for SEARCH_FLOOR: once in the text is in passing; what
 * was said on it (a person's words, a note) is what people search for, so it never is.
 */
const about = (h: SearchHit, t: number) => (h.title[t] ? 1 : Math.max(h.body[t]! > 0 ? place(h, t) : 0, h.said[t] ? 0.5 : 0));

/**
 * How much each record is about the query, 0 to 1, or null when it has too little of it. Having every
 * term counts most, then where: in the title, many times in the text, once in the text, only in what was
 * said. Rarer terms count more; `records` is how many there are to find among (the workspace's).
 * In Chinese and Japanese two characters across a word boundary make a pair no record has: those don't count.
 * A record with less than half of what was asked is left out, and so is one that only mentions it in
 * passing (once in its text) where others are about it (SEARCH_FLOOR): the best match always stays.
 */
export function searchScores(terms: string[], hits: SearchHit[], records: number): (number | null)[] {
  const has = (h: SearchHit, t: number) => h.title[t] || h.body[t]! > 0 || h.said[t];
  const docs = hits.map((h) => new Set(terms.filter((_, t) => has(h, t))));
  const weight = rarity(docs, Math.max(0, records - hits.length));
  const counted = terms.map((term) => !(CJK_PAIR.test(term) && !docs.some((d) => d.has(term))));
  const total = terms.reduce((s, term, t) => s + (counted[t] ? weight(term) : 0), 0);
  const found = hits.map((h) => {
    let present = 0;
    let placed = 0;
    let said = 0;
    terms.forEach((term, t) => {
      if (!counted[t] || !has(h, t)) return;
      const w = weight(term);
      present += w;
      placed += w * place(h, t);
      said += w * about(h, t);
    });
    if (!total || present / total < SEARCH_MIN) return null;
    return { score: (0.6 * present + 0.4 * placed) / total, about: said / total };
  });
  const best = Math.max(0, ...found.map((f) => f?.about ?? 0));
  return found.map((f) => (f && f.about >= SEARCH_FLOOR * best ? f.score : null));
}

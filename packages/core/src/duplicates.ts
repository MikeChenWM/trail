/**
 * Whether a new record may be one that is already open, from its title; and the words and their weights
 * the other comparisons of texts use too (relevance.ts).
 *
 * Words are weighted by how rare they are among the open records (their titles and what they say), so
 * words most records share, like "agent" or "record" in a project about agents, count for little and
 * what tells records apart counts for much. Chinese and Japanese have no spaces: there, pairs of
 * characters stand in for words.
 */

/** Below this many records, how rare a word is says little: they all count about the same. */
export const PRIOR_RECORDS = 20;
/** A new title this close to an open one is refused unless the caller forces it. */
export const DUPLICATE_THRESHOLD = 0.5;

const STOP = new Set(
  (
    "a an the and or but nor of to in on at for by with without from into onto over under as is are was were be been being " +
    "it its this that these those there their they them then than so not no can cant cannot isnt doesnt dont wont arent " +
    "has have had do does did what when where which who whom how why if else up down out off only also just more most less " +
    "own each every one any all some other others such like about after before again still yet very too via per we our us " +
    "you your i my me he she his her whose will would should could may might must shall here now new get gets got"
  ).split(" "),
);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/**
 * Characters that tie Chinese and Japanese words together (particles, pronouns, "this one", "a bit"): a
 * pair with one in it is no word of its own, as "the" isn't in English.
 */
const CJK_STOP = new Set([
  // Chinese: particles, pronouns, measure words, conjunctions (de, le, zhe, ge, men, shi, zai, he, wo, ni, ...)
  ..."\u7684\u4e86\u7740\u8fd9\u90a3\u4e2a\u4eec\u5417\u5462\u5427\u554a\u4e48\u662f\u5728\u548c\u4e0e\u53ca\u6216\u4e5f\u5c31\u90fd\u53c8\u5f88\u628a\u88ab\u7ed9\u8ba9\u6211\u4f60\u4ed6\u5979\u5b83\u4e4b\u5176\u800c\u4e14\u4e9b",
  // Japanese particles and endings (no, wa, ga, wo, ni, de, to, mo, ta, te, da, su)
  ..."\u306e\u306f\u304c\u3092\u306b\u3067\u3068\u3082\u305f\u3066\u3060\u3059",
]);
/** "a bit": each character is in words of its own, but where they're the pair, they're filler. */
const CJK_STOP_PAIRS = new Set(["\u4e00\u4e0b"]);

function stem(w: string): string {
  if (/\d/.test(w)) return w;
  // "ads", "dbs": three letters, a plural
  if (w.length <= 3) return /^[a-z][^aeious]s$/.test(w) ? w.slice(0, 2) : w;
  let s = w;
  if (s.endsWith("ies") && s.length > 4) s = `${s.slice(0, -3)}y`;
  else if (s.endsWith("sses")) s = s.slice(0, -2);
  else if (s.endsWith("s") && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.endsWith("ing") && s.length > 5) s = s.slice(0, -3);
  else if (s.endsWith("ed") && s.length > 4) s = s.slice(0, -2);
  if (s.endsWith("e") && s.length > 4) s = s.slice(0, -1);
  return s;
}

/**
 * The words of a text, as Trail compares texts (the duplicate check, which skills fit a record, search):
 * lowercased, stemmed, without the commonest English ones; pairs of characters in Chinese and Japanese.
 */
export function textWords(text: string): Set<string> {
  const out = new Set<string>();
  const t = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’]s\b/gu, "")
    .replace(/['’]/gu, "");
  for (const [run] of t.matchAll(/[\p{L}\p{N}]+/gu)) {
    // Split a run where it changes between CJK and other scripts: Latin letters then Han ones are two words.
    for (const [part] of run.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)) {
      if (CJK.test(part)) {
        // A character of a stop pair where the pair is, or a stop character, makes no pair with its neighbours.
        const cs = [...part];
        const stop = cs.map((c) => CJK_STOP.has(c));
        for (let i = 0; i < cs.length - 1; i++) if (CJK_STOP_PAIRS.has(cs[i]! + cs[i + 1]!)) stop[i] = stop[i + 1] = true;
        if (cs.length === 1 && !stop[0]) out.add(cs[0]!);
        for (let i = 0; i < cs.length - 1; i++) if (!stop[i] && !stop[i + 1]) out.add(cs[i]! + cs[i + 1]!);
      } else if ((part.length > 1 || /\d/.test(part)) && !STOP.has(part)) out.add(stem(part));
    }
  }
  return out;
}

export interface OpenRecordText {
  title: string;
  body?: string;
}

/**
 * A title's lead-in: a tag in brackets ("[Grok test]", or in CJK corner brackets) or a word or two before a
 * colon or a bar ("Landing:", "CLI |"), with the rest of the title after it; null when it has none.
 * Full-width colons, bars and brackets count as theirs (NFKC).
 */
export function leadIn(title: string): { lead: string; rest: string } | null {
  const m = /^\s*(\[[^\]]{1,40}\]|【[^】]{1,40}】|\([^)]{1,40}\)|[^\s:|[\]【】()][^:|\n]{0,39}?\s*[:|])\s*(.*)$/su.exec(title.normalize("NFKC"));
  if (!m || !textWords(m[2]!).size) return null;
  const lead = textWords(m[1]!);
  // Before a colon, a few words at most: "The login button does nothing: on Safari" is about the button.
  if (!/^[[【(]/u.test(m[1]!.trim()) && (lead.size > 3 || [...m[1]!].length > 24)) return null;
  return { lead: [...lead].sort().join(" "), rest: m[2]! };
}

/**
 * Two titles as compared: where both open with the same lead-in ("[Grok test] …", "Landing: …"), only
 * what follows it, since that is what tells them apart.
 */
function afterSharedLeadIn(a: string, b: string): [string, string] {
  for (let i = 0; i < 3; i++) {
    const x = leadIn(a);
    const y = leadIn(b);
    if (!x || !y || x.lead !== y.lead) break;
    [a, b] = [x.rest, y.rest];
  }
  return [a, b];
}

/**
 * The open records a new title may duplicate, closest first, each with its score (0 to 1).
 * How rare each word is comes from all of `open`: their titles and bodies, and the new title. Titles that
 * open with the same lead-in are compared by what follows it.
 */
export function similarOpen<T extends OpenRecordText>(title: string, open: T[], threshold = DUPLICATE_THRESHOLD): (T & { score: number })[] {
  if (!textWords(title).size) return [];
  const titles = open.map((r) => textWords(r.title));
  const weight = rarity([textWords(title), ...open.map((r, i) => new Set([...titles[i]!, ...textWords(r.body ?? "")]))]);
  const total = (ws: Set<string>) => {
    let s = 0;
    for (const w of ws) s += weight(w);
    return s;
  };
  return open
    .map((r) => {
      const [a, b] = afterSharedLeadIn(title, r.title);
      const mine = textWords(a);
      const theirs = textWords(b);
      let shared = 0;
      for (const w of mine) if (theirs.has(w)) shared += weight(w);
      const least = Math.min(total(mine), total(theirs));
      return { ...r, score: least ? shared / least : 0 };
    })
    .filter((r) => r.score >= threshold)
    .sort((a, b) => b.score - a.score);
}

/**
 * How much a word tells texts apart, from how many of `texts` (each a set of its words) have it: BM25's
 * inverse document frequency, as if `prior` more texts had none of it, so a few texts weigh words about
 * the same. A word none has weighs most.
 */
export function rarity(texts: Iterable<Set<string>>, prior = PRIOR_RECORDS): (word: string) => number {
  const df = new Map<string, number>();
  let n = prior;
  for (const ws of texts) {
    n++;
    for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);
  }
  return (w) => {
    const d = df.get(w) ?? 0;
    return Math.log((n - d + 0.5) / (d + 0.5) + 1);
  };
}

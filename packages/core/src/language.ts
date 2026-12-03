// The language a person works in: what their agents talk to them in and write for them, notes into
// approvals, results, briefs, skill titles. Trail's own screens follow it where they have it, and so
// does the message a receipt gives an agent to hand on at an approval; the rest agents read from Trail (the
// guide, receipts, trail next) stays English, as do code, commands and a repository's own rules about
// its language.
import { z } from "zod";
import { personWords } from "./decided.ts";

/** The scripts a check can tell apart. Languages that share one (English, Español) can't be told apart. */
type Script = "latin" | "han" | "japanese" | "hangul" | "cyrillic" | "greek" | "arabic" | "hebrew" | "devanagari" | "thai";

/**
 * Each named in itself, as its speakers would look for it. Chinese, Japanese and Korean names are escapes,
 * so the repo stays English to read (checks/docs.test.ts); people see the names.
 */
export const LANGUAGES = [
  { tag: "en", name: "English (US)", script: "latin" },
  { tag: "en-GB", name: "English (UK)", script: "latin" },
  { tag: "zh-CN", name: "\u7b80\u4f53\u4e2d\u6587", script: "han" },
  { tag: "zh-TW", name: "\u7e41\u9ad4\u4e2d\u6587", script: "han" },
  { tag: "ja", name: "\u65e5\u672c\u8a9e", script: "japanese" },
  { tag: "ko", name: "\ud55c\uad6d\uc5b4", script: "hangul" },
  { tag: "es", name: "Español (Latinoamérica)", script: "latin" },
  { tag: "es-ES", name: "Español (España)", script: "latin" },
  { tag: "fr", name: "Français", script: "latin" },
  { tag: "de", name: "Deutsch", script: "latin" },
  { tag: "pt-BR", name: "Português (Brasil)", script: "latin" },
  { tag: "it", name: "Italiano", script: "latin" },
  { tag: "nl", name: "Nederlands", script: "latin" },
  { tag: "sv", name: "Svenska", script: "latin" },
  { tag: "da", name: "Dansk", script: "latin" },
  { tag: "nb", name: "Norsk", script: "latin" },
  { tag: "fi", name: "Suomi", script: "latin" },
  { tag: "pl", name: "Polski", script: "latin" },
  { tag: "tr", name: "Türkçe", script: "latin" },
  { tag: "vi", name: "Tiếng Việt", script: "latin" },
  { tag: "id", name: "Bahasa Indonesia", script: "latin" },
  { tag: "ru", name: "Русский", script: "cyrillic" },
  { tag: "uk", name: "Українська", script: "cyrillic" },
  { tag: "el", name: "Ελληνικά", script: "greek" },
  { tag: "ar", name: "العربية", script: "arabic" },
  { tag: "he", name: "עברית", script: "hebrew" },
  { tag: "hi", name: "हिन्दी", script: "devanagari" },
  { tag: "th", name: "ไทย", script: "thai" },
] as const satisfies readonly { tag: string; name: string; script: Script }[];

export type LanguageTag = (typeof LANGUAGES)[number]["tag"];
export const LANGUAGE_TAGS = LANGUAGES.map((l) => l.tag) as LanguageTag[];
export interface Language {
  tag: LanguageTag;
  name: string;
}

/** The language behind a tag, or null for one Trail doesn't list (an older or newer server's). */
export function languageOf(tag: string | null | undefined): Language | null {
  const l = LANGUAGES.find((x) => x.tag === tag);
  return l ? { tag: l.tag, name: l.name } : null;
}

/**
 * The listed language closest to what a browser or system asks for, in order of preference: an exact tag,
 * then the same language (zh-Hant and zh-HK read traditional characters), else English.
 */
export function closestLanguage(asked: readonly string[]): LanguageTag {
  for (const raw of asked) {
    const want = raw.trim().replace(/_/g, "-").toLowerCase();
    if (!want) continue;
    const exact = LANGUAGES.find((l) => l.tag.toLowerCase() === want);
    if (exact) return exact.tag;
    const [base, ...rest] = want.split("-");
    if (base === "zh") return rest.some((p) => ["hant", "tw", "hk", "mo"].includes(p)) ? "zh-TW" : "zh-CN";
    // Norwegian is asked for as no, nb or nn; British spelling is read across the Commonwealth.
    if (base === "no" || base === "nn") return "nb";
    if (base === "en" && rest.some((p) => ["au", "nz", "ie", "za", "in", "sg"].includes(p))) return "en-GB";
    const same = LANGUAGES.find((l) => l.tag.toLowerCase().split("-")[0] === base);
    if (same) return same.tag;
  }
  return "en";
}

/**
 * The languages Trail's own words come in, for people: English, the source, and each with a file of its
 * words beside the pages, the landing and the CLI (a test holds the three to this list). Six, not every
 * one agents work in: each change of copy is made in each (docs/design.md). A person in any other reads
 * Trail in a variant of theirs where there is one (es-ES reads es), else in English; their agents still
 * write in theirs.
 */
export const SCREEN_LANGUAGES: readonly LanguageTag[] = ["en", "zh-CN", "zh-TW", "ja", "ko", "es"];

/**
 * The languages a person picks from on Trail's screens: every one agents work in but those written right
 * to left, which the screens can't be laid out for. An agent still sets one for them (`trail language`).
 */
export const MENU_LANGUAGES: readonly Language[] = LANGUAGES.filter((l) => l.script !== "arabic" && l.script !== "hebrew").map(({ tag, name }) => ({
  tag,
  name,
}));

/**
 * The landing's own address in each language on the hosted cloud, so people and search engines
 * can reach every one: English at /, each other at its tag in lowercase (/ja, /zh-tw). / itself is
 * English for everyone; these don't move.
 */
export function siteAddress(tag: LanguageTag): string {
  return tag === "en" ? "/" : `/${tag.toLowerCase()}`;
}

/** The language a site address is in, of those Trail's words come in other than English, which is /; else null. */
export function siteLanguageAt(path: string): LanguageTag | null {
  const want = path.replace(/(.)\/+$/, "$1").toLowerCase();
  return SCREEN_LANGUAGES.find((t) => t !== "en" && siteAddress(t) === want) ?? null;
}

/**
 * Addresses the landing had that now go to the English one at /, for good: each language Trail's words
 * don't come in (/fr, /pt-br), and /en, English by choice while / picked a language for each visitor.
 */
export const FORMER_SITE_ADDRESSES: readonly string[] = [...LANGUAGE_TAGS.filter((t) => !SCREEN_LANGUAGES.includes(t)).map(siteAddress), "/en"];

const base = (tag: string) => tag.split("-")[0]!.toLowerCase();

/** What Trail shows a person in: their language when Trail's words come in it, else a variant of it, else English. */
export function screenLanguage(tag: string | null | undefined): LanguageTag {
  if (!tag) return "en";
  return SCREEN_LANGUAGES.find((l) => l === tag) ?? SCREEN_LANGUAGES.find((l) => base(l) === base(tag)) ?? "en";
}

/** Whether Trail's words come in `tag` or a variant of it, so what it shows reads as theirs. */
export const hasWordsIn = (tag: string | null | undefined): boolean => !!tag && base(screenLanguage(tag)) === base(tag);

/** For a browser or system's languages, most wanted first: the first one Trail's words come in, else English. */
export function screenLanguageFor(asked: readonly string[]): LanguageTag {
  for (const one of asked) {
    const tag = closestLanguage([one]);
    if ((tag !== "en" || /^en\b/i.test(one.trim())) && hasWordsIn(tag)) return screenLanguage(tag);
  }
  return "en";
}

/** The languages an Accept-Language header asks for, most wanted first. */
export function acceptedLanguages(header: string | null | undefined): string[] {
  return (header ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = Number(
        params
          .find((p) => p.trim().startsWith("q="))
          ?.trim()
          .slice(2) ?? 1,
      );
      return { tag: tag.trim(), q: Number.isFinite(q) ? q : 0 };
    })
    .filter((l) => l.tag && l.tag !== "*" && l.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((l) => l.tag);
}

/** A person sets their language; their agent hands on their words. */
export const languageInput = z.object({
  language: z.enum(LANGUAGE_TAGS as [LanguageTag, ...LanguageTag[]]),
  ...personWords,
});

/** What an agent reads where it starts: one line, in Trail's English, naming the language in itself. */
export function languageLine(person: string, language: Language): string {
  return `${person} works in ${language.name}: talk to them and write notes, approval asks, results, briefs and skill titles in ${language.name}. Code, commands and a repository's own rules about its language stay as they are.`;
}

const SCRIPT_OF: [Script, RegExp][] = [
  ["latin", /\p{Script=Latin}/u],
  ["han", /\p{Script=Han}/u],
  ["japanese", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["hangul", /\p{Script=Hangul}/u],
  ["cyrillic", /\p{Script=Cyrillic}/u],
  ["greek", /\p{Script=Greek}/u],
  ["arabic", /\p{Script=Arabic}/u],
  ["hebrew", /\p{Script=Hebrew}/u],
  ["devanagari", /\p{Script=Devanagari}/u],
  ["thai", /\p{Script=Thai}/u],
];
/** A character of these says about as much as a few Latin letters. */
const DENSE = new Set<Script>(["han", "japanese", "hangul"]);
/** Which scripts a language's own text is written in: Japanese also uses kanji, Korean sometimes hanja. */
const OWN: Record<Script, Script[]> = {
  latin: ["latin"],
  han: ["han"],
  japanese: ["japanese", "han"],
  hangul: ["hangul", "han"],
  cyrillic: ["cyrillic"],
  greek: ["greek"],
  arabic: ["arabic"],
  hebrew: ["hebrew"],
  devanagari: ["devanagari"],
  thai: ["thai"],
};

/** What isn't prose: code, links, paths, record keys, options, and quotes, which keep their own language. */
function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|«[^»\n]*»|„[^“\n]*“/g, " ")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[\x21-\x7e]+/gi, " ")
    .replace(/[\w.~-]*[\\/][\w.~/\\-]*/g, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ")
    .replace(/\b[A-Z][A-Z0-9]*-\d+\b/g, " ")
    .replace(/(^|\s)--?[\w-]+/g, " ");
}

/**
 * The small words each Latin-script language can't do without, chosen so that few belong to two (Danish,
 * Norwegian and Swedish read each other, so they count as one). Names, code and the words a field uses
 * aren't among them, so a note full of English terms in another language's sentences still reads as that one.
 */
const LATIN_WORDS: Record<string, string> = {
  en: "the and is are i it it's i'd i'm you you're your this that with for of to should would what now not only if was has have will yes can we do does be been from they there which",
  es: "el los las del y es está están pero como más para con por una puedes quieres sugiero lo se sí ya hay esto eso muy también cuando qué cómo",
  pt: "os é não você uma isso mas mais também são do da dos das com em ao sim já foi tem quer sugiro está",
  fr: "le les des est et une pour avec qui ne pas oui ce cette je vous tu il sur au du c'est j'ai sont mais plus où",
  de: "der die das und ist ein eine nicht mit für zu ich du sie es auf den dem wir soll kann auch noch oder wie wenn schon jetzt",
  it: "il gli di è un una per con che non questo questa sono del della anche ma più già come ho hai",
  nl: "het een en niet met voor van ik je dat dit op zijn wil ook nog maar wat kan al",
  nordic: "och är det ett att inte med för jag på som av den har kan ska nu också og er et ikke af skal også å nå",
  fi: "ja on ei se että tämä kun mutta olen voi kyllä nyt myös onko ovat",
  pl: "i w z na jest nie że się do tak czy jak ale już też co",
  tr: "ve bir bu mı mi ne değil evet için ile çok ama şimdi olarak",
  vi: "và là không có của cho được này những một tôi bạn đã sẽ",
  id: "dan yang ini itu tidak dengan untuk di ke saya anda apa sudah bisa akan juga",
};
const LATIN_SETS = Object.entries(LATIN_WORDS).map(([family, words]) => [family, new Set(words.split(" "))] as const);
/** The family of LATIN_WORDS a Latin-script language's text is counted in. */
function latinFamily(tag: string): string {
  const base = tag.split("-")[0]!;
  return ["sv", "da", "nb"].includes(base) ? "nordic" : base;
}

/**
 * Whether text an agent wrote for its person is plainly in another language than theirs: a Chinese reader's
 * note with no Chinese in it, an English reader's result written in Chinese, a Spanish reader's ask written
 * in English. Generous: code, commands, links, paths, keys, names and quotes don't count, a short line says
 * nothing, and mixed text in their language is theirs. Between languages that share a script it goes by
 * their small words, and only says so when another's are many and theirs next to none.
 */
export function inAnotherLanguage(text: string | null | undefined, tag: string | null | undefined): boolean {
  const lang = LANGUAGES.find((l) => l.tag === tag);
  if (!text || !lang) return false;
  const own = new Set(OWN[lang.script]);
  const words = prose(text);
  let mine = 0;
  let all = 0;
  for (const ch of words) {
    const s = SCRIPT_OF.find(([, re]) => re.test(ch))?.[0];
    if (!s) continue;
    const weight = DENSE.has(s) ? 3 : 1;
    all += weight;
    if (own.has(s)) mine += weight;
  }
  // A few words (a product name, "LGTM, ship it?") say nothing about the language it's in.
  if (all < 16) return false;
  if (mine / all < 0.15) return true;
  if (lang.script !== "latin") return false;
  const family = latinFamily(lang.tag);
  const count = new Map<string, number>();
  for (const w of words
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .match(/[\p{L}']+/gu) ?? [])
    for (const [f, set] of LATIN_SETS) if (set.has(w)) count.set(f, (count.get(f) ?? 0) + 1);
  const theirs = count.get(family) ?? 0;
  const other = Math.max(0, ...[...count].filter(([f]) => f !== family).map(([, n]) => n));
  return other >= 4 && theirs * 4 <= other;
}

/** Said once on the receipt, never a refusal: what to write it in, and how to put this one right. */
export function anotherLanguageHint(what: string, person: string, language: Language, fix: string): string {
  return `This ${what} isn't in ${language.name}, the language ${person} works in. Write what they read in ${language.name}; ${fix}`;
}

import { describe, expect, it } from "vitest";
import {
  FORMER_SITE_ADDRESSES,
  LANGUAGES,
  MENU_LANGUAGES,
  SCREEN_LANGUAGES,
  acceptedLanguages,
  closestLanguage,
  hasWordsIn,
  inAnotherLanguage,
  languageInput,
  languageLine,
  languageOf,
  screenLanguage,
  screenLanguageFor,
  siteAddress,
  siteLanguageAt,
} from "./language.ts";

describe("a person's language", () => {
  it("is found from what a browser asks for", () => {
    expect(closestLanguage(["zh-CN", "en"])).toBe("zh-CN");
    expect(closestLanguage(["zh"])).toBe("zh-CN");
    expect(closestLanguage(["zh-Hans-CN"])).toBe("zh-CN");
    expect(closestLanguage(["zh-HK"])).toBe("zh-TW");
    expect(closestLanguage(["zh-Hant"])).toBe("zh-TW");
    expect(closestLanguage(["pt-PT"])).toBe("pt-BR");
    expect(closestLanguage(["en-GB"])).toBe("en-GB");
    expect(closestLanguage(["en-AU"])).toBe("en-GB");
    expect(closestLanguage(["en-US"])).toBe("en");
    expect(closestLanguage(["es-MX"])).toBe("es");
    expect(closestLanguage(["es-ES"])).toBe("es-ES");
    expect(closestLanguage(["no"])).toBe("nb");
    expect(closestLanguage(["nn-NO"])).toBe("nb");
    expect(closestLanguage(["xx", "ja-JP"])).toBe("ja");
    expect(closestLanguage(["xx"])).toBe("en");
    expect(closestLanguage([])).toBe("en");
  });

  it("is one Trail lists, each named in itself", () => {
    expect(languageInput.safeParse({ language: "zh-CN" }).success).toBe(true);
    expect(languageInput.safeParse({ language: "klingon" }).success).toBe(false);
    expect(languageOf("zh-CN")).toEqual({ tag: "zh-CN", name: "简体中文" });
    expect(languageOf("tlh")).toBeNull();
    expect(new Set(LANGUAGES.map((l) => l.tag)).size).toBe(LANGUAGES.length);
  });

  it("is said to agents in one line", () => {
    const line = languageLine("Sam", languageOf("zh-CN")!);
    expect(line).toContain("Sam works in 简体中文");
    expect(line).not.toMatch(/\n/);
    expect(line.length).toBeLessThan(220);
  });
});

describe("the site's address in each language", () => {
  it("is English at /, every other its tag in lowercase", () => {
    expect(siteAddress("en")).toBe("/");
    expect(siteAddress("zh-TW")).toBe("/zh-tw");
    expect(siteAddress("pt-BR")).toBe("/pt-br");
  });
  it("reads back only for a language Trail's words come in", () => {
    for (const tag of SCREEN_LANGUAGES.filter((t) => t !== "en")) expect(siteLanguageAt(siteAddress(tag))).toBe(tag);
    expect(siteLanguageAt("/en")).toBeNull();
    expect(siteLanguageAt("/ZH-TW/")).toBe("zh-TW");
    expect(siteLanguageAt("/")).toBeNull();
    expect(siteLanguageAt("/needs-you")).toBeNull();
    expect(siteLanguageAt("/ar")).toBeNull();
    expect(siteLanguageAt("/fr")).toBeNull();
  });
  it("sends every other language's address to English, and none Trail's words come in", () => {
    expect(FORMER_SITE_ADDRESSES).toContain("/fr");
    expect(FORMER_SITE_ADDRESSES).toContain("/pt-br");
    expect(FORMER_SITE_ADDRESSES).toContain("/en-gb");
    // and /en, English by choice when / picked a language for each visitor: / is English for everyone now
    expect(FORMER_SITE_ADDRESSES).toContain("/en");
    expect(FORMER_SITE_ADDRESSES.length).toBe(LANGUAGES.length - SCREEN_LANGUAGES.length + 1);
    for (const tag of SCREEN_LANGUAGES) expect(FORMER_SITE_ADDRESSES).not.toContain(siteAddress(tag));
  });
  it("never takes a place the app has, nor does a former one", () => {
    for (const address of [...SCREEN_LANGUAGES.map(siteAddress), ...FORMER_SITE_ADDRESSES])
      expect([
        "/needs-you",
        "/open",
        "/finished",
        "/agents",
        "/skills",
        "/signin",
        "/device",
        "/install",
        "/terms",
        "/privacy",
        "/r",
        "/projects",
        "/api",
      ]).not.toContain(address);
  });
});

describe("what an agent wrote in another language", () => {
  const zh = (t: string) => inAnotherLanguage(t, "zh-CN");
  const en = (t: string) => inAnotherLanguage(t, "en");

  it("is caught when a Chinese reader gets no Chinese at all", () => {
    expect(zh("Ship it? I'd ship it now: the tests pass and the screenshots show both themes.")).toBe(true);
    expect(zh('Release it? I suggest yes. You said "通过" earlier, and it is live on staging.')).toBe(true);
  });

  it("is fine in Chinese with code, names, paths and links in it", () => {
    expect(zh("要发布吗？我建议发布。Trail 的 CLI 改了 `trail next`，见 apps/cli/src/main.ts 和 https://example.com/docs/a-long-path。")).toBe(false);
    expect(zh("PR 已合进 main，T-90 等你看。")).toBe(false);
    expect(zh("要上线吗？我建议上线：Settings 的 Account 里多了一行 Language，onboarding 也问了一次，dark mode 和 phone width 都看过。")).toBe(false);
  });

  it("is caught on a short ask with no Chinese in it", () => {
    expect(zh("Pick A? I suggest A: cheapest.")).toBe(true);
  });

  it("isn't caught on a few words, or on what isn't prose", () => {
    expect(zh("LGTM, ship it?")).toBe(false);
    expect(zh("```\nconst x = compute(everything, carefully, now);\n```\n`pnpm test` T-90 https://ontrail.si/a/b/c")).toBe(false);
    expect(zh('"The whole quoted English sentence that the person wrote in English stays as it is."')).toBe(false);
    expect(zh("")).toBe(false);
    expect(zh(null as unknown as string)).toBe(false);
  });

  it("is caught when an English reader gets Chinese, names and all", () => {
    expect(en("要发布吗？我建议发布：Trail 的测试都过了，截图在上面。")).toBe(true);
    expect(en("Release it? I'd release: the tests pass, and 发布 is what you called it.")).toBe(false);
  });

  it("tells languages that share a script apart by their small words, only when it's plain", () => {
    const release = "Release it? I'd release now: the tests pass and the screenshots show it.";
    expect(inAnotherLanguage(release, "es")).toBe(true);
    expect(inAnotherLanguage(release, "de")).toBe(true);
    expect(inAnotherLanguage(release, "vi")).toBe(true);
    expect(inAnotherLanguage(release, "en-GB")).toBe(false);
    expect(inAnotherLanguage("¿Lo publico? Sugiero publicarlo: el arreglo está en producción y las pruebas pasan.", "en")).toBe(true);
    expect(inAnotherLanguage("¿Lo publico? Sugiero publicarlo: el arreglo está en producción y las pruebas pasan.", "es-ES")).toBe(false);
    // Their language with the field's English in it is theirs.
    expect(inAnotherLanguage("¿Publico el fix? El CI está green, the tests pass y el deploy es reversible.", "es")).toBe(false);
    expect(inAnotherLanguage("Soll ich es mergen? Ich würde: der Build ist grün, die Tests laufen und the screenshots show it.", "de")).toBe(false);
    // Danish, Norwegian and Swedish read each other.
    expect(inAnotherLanguage("Skal jeg slå det sammen? Jeg ville gøre det: det er testet og det virker også på telefonen.", "sv")).toBe(false);
    // A few words, or words without the small ones, say nothing.
    expect(inAnotherLanguage("Pick A? I suggest A: cheapest.", "es")).toBe(false);
    expect(inAnotherLanguage("Merge PR? Staging green, Lighthouse 98, screenshots attached.", "fr")).toBe(false);
  });

  it("reads kana and kanji as Japanese, hangul as Korean", () => {
    expect(inAnotherLanguage("リリースしますか？テストはすべて通りました。スクリーンショットを見てください。", "ja")).toBe(false);
    expect(inAnotherLanguage("要发布吗？我建议发布：测试都过了，截图在上面，深色浅色都看过了。", "ja")).toBe(false);
    expect(inAnotherLanguage("Release it? I'd release now: the tests pass and the screenshots show it.", "ja")).toBe(true);
    expect(inAnotherLanguage("배포할까요? 테스트는 모두 통과했고 스크린샷은 위에 있습니다.", "ko")).toBe(false);
    expect(inAnotherLanguage("배포할까요? 테스트는 모두 통과했고 스크린샷은 위에 있습니다.", "zh-CN")).toBe(true);
  });

  it("knows nothing for a language it doesn't list, or none", () => {
    expect(inAnotherLanguage("Release it? I'd release now: the tests pass and the screenshots show it.", null)).toBe(false);
    expect(inAnotherLanguage("Release it? I'd release now: the tests pass and the screenshots show it.", "tlh")).toBe(false);
  });
});

describe("the language Trail's screens show", () => {
  it("is the person's when Trail's words come in it, else English", () => {
    expect(SCREEN_LANGUAGES[0]).toBe("en");
    expect(screenLanguage("zh-CN")).toBe("zh-CN");
    expect(screenLanguage("tlh")).toBe("en");
    expect(screenLanguage(null)).toBe("en");
  });

  it("is a variant of theirs where Trail has one, else English, while their agents keep theirs", () => {
    expect(screenLanguage("es-ES")).toBe("es");
    expect(screenLanguage("en-GB")).toBe("en");
    expect(screenLanguage("fr")).toBe("en");
    expect(screenLanguage("ar")).toBe("en");
    expect([hasWordsIn("es-ES"), hasWordsIn("en-GB"), hasWordsIn("zh-TW")]).toEqual([true, true, true]);
    expect([hasWordsIn("fr"), hasWordsIn("he"), hasWordsIn(null)]).toEqual([false, false, false]);
    expect(languageInput.safeParse({ language: "fr", said: "x", asked: "y", summary: "z" }).success).toBe(true);
  });

  it("is picked on the screens from every language but those written right to left", () => {
    const tags = MENU_LANGUAGES.map((l) => l.tag);
    expect(tags).not.toContain("ar");
    expect(tags).not.toContain("he");
    expect(tags).toContain("fr");
    expect(tags.length).toBe(LANGUAGES.length - 2);
  });

  it("is the first a browser asks for that Trail has", () => {
    expect(acceptedLanguages("fr-CH, fr;q=0.9, zh-CN;q=0.8, *;q=0.5")).toEqual(["fr-CH", "fr", "zh-CN"]);
    expect(acceptedLanguages("en;q=0.2, zh;q=0.9")).toEqual(["zh", "en"]);
    expect(acceptedLanguages("")).toEqual([]);
    expect(screenLanguageFor(acceptedLanguages("zh-CN,zh;q=0.9,en;q=0.8"))).toBe("zh-CN");
    expect(screenLanguageFor(["en-US", "zh-CN"])).toBe("en");
    expect(screenLanguageFor(["xx", "zh"])).toBe("zh-CN");
    expect(screenLanguageFor(["fr-FR", "ja"])).toBe("ja");
    expect(screenLanguageFor(["es-ES"])).toBe("es");
    expect(screenLanguageFor(["en-AU", "zh-CN"])).toBe("en");
    expect(screenLanguageFor([])).toBe("en");
  });
});

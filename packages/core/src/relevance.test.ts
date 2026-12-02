import { describe, expect, it } from "vitest";
import { searchScores, searchTerms, skillsThatFit, type SearchHit } from "./relevance.ts";

// A person's ledger: mostly software work, a little about the ads of a shop they run.
const AMONG = [
  "A request no longer writes to the database just to note when its token was last used",
  "The landing and docs say plainly how data is kept safe: export, deleting an account, tokens kept only as hashes",
  "Commits carry an author address made from this computer's name; set a public one before the history goes public",
  "Rules a person sets in advance for which steps need them: by project, by agent, by condition",
  "The repo's public face: agent instructions for anyone, CI on pull requests, a README that shows it",
  "Users who sign in with Google land on an empty page after the redirect",
  "Package the desktop app: signed, notarized, updating itself",
  "One formatter and linter for the repo, run once before going public",
  "The duplicate check doesn't stop a record for words every record shares",
  "Results take video and PDF",
  "结算快照同时执行的查询从 6 条降到 2 条",
  "落地页的中文版换上中文截图",
  "桌面端离线时记录先存在本机，联网后补发",
  "设置页切换语言后立刻生效，不用重新登录",
  "看一下这个登录报错",
  "导出全部记录为 JSON 和 Markdown",
  "Move the shop's checkout to the new payment provider",
  "上周 Facebook 广告花费比预算高了 30%",
].map((title) => ({ title }));

const ADS = {
  name: "ad-account-api",
  title: null,
  description:
    "Call the ads platform's marketing API directly for the shop's ad account using a personal system user token. Use whenever someone asks to pull " +
    'Facebook ad account data, campaigns, ad sets, budgets or spend, or to create, pause or edit a campaign, says things like "拉一下 Facebook 广告数据", ' +
    '"查一下这个 campaign 的预算", or names the shop\'s 广告账户.',
};
const RELEASE = {
  name: "release-routine",
  title: null,
  description: "How a release of the desktop app goes: bump the version, build, sign and notarize, upload, and check the update arrives.",
};

const fits = (title: string, project = "General", body = "") => skillsThatFit([ADS, RELEASE], [{ title, body, project }], AMONG).map((f) => f.skill.name);

describe("which skills fit a record", () => {
  it.each([
    ["拉一下上周 Facebook 广告数据", "Shop"],
    ["查一下这个 campaign 的预算", "General"],
    ["Pause the summer sale campaign and move its budget", "General"],
    ["Weekly ad spend report", "Marketing"],
    ["Facebook ads: which campaigns overspent", "General"],
    ["广告账户本月花费", "General"],
  ])("a skill fits work it is about: %s", (title, project) => {
    expect(fits(title, project)).toEqual(["ad-account-api"]);
  });

  it.each([
    // Each shares a word or two with the ads skill (token, user, account, budget, data).
    ["Users can't sign in with an expired token", "Website"],
    ["Token expires too early for users", "Website"],
    ["Create a budget for the offsite", "General"],
    ["检查一下这个报错的数据", "General"],
    ["看一下这个登录 bug", "General"],
    ["A request no longer writes to the database just to note when its token was last used", "Trail"],
    ["The landing and docs say plainly how data is kept safe: export, deleting an account, tokens kept only as hashes", "Trail"],
  ])("not work that only shares a word with it: %s", (title, project) => {
    expect(fits(title, project)).toEqual([]);
  });

  it("each skill fits its own work, closest first, with the records it fits", () => {
    const found = skillsThatFit(
      [ADS, RELEASE],
      [
        { title: "Release the desktop app: sign, notarize and check the update", project: "App" },
        { title: "Users can't sign in with an expired token", project: "Website" },
        { title: "Weekly ad spend report", project: "Marketing" },
      ],
      AMONG,
    );
    expect(found.map((f) => [f.skill.name, f.records])).toEqual([
      ["release-routine", [0]],
      ["ad-account-api", [2]],
    ]);
  });

  it("the text counts, less than the title", () => {
    const fit = (body: string) => skillsThatFit([ADS], [{ title: "Numbers for Monday", body }], AMONG, 0)[0]?.fit ?? 0;
    const about = fit("How much each ad set spent last week, and which campaigns went over budget.");
    expect(about).toBeGreaterThan(fit("The release went out on Friday."));
    expect(about).toBeLessThan(skillsThatFit([ADS], [{ title: "Which campaigns went over budget" }], AMONG, 0)[0]!.fit);
  });

  it("nothing to fit, nothing found", () => {
    expect(skillsThatFit([], [{ title: "Weekly ad spend report" }], AMONG)).toEqual([]);
    expect(skillsThatFit([ADS], [], AMONG)).toEqual([]);
  });
});

describe("search terms", () => {
  it("are words as the other comparisons see them, Chinese in pairs", () => {
    expect(searchTerms("测试 Grok")).toEqual(["测试", "grok"]);
    expect(searchTerms("The failing tests")).toEqual(["fail", "test"]);
    expect(searchTerms("登录流程")).toEqual(["登录", "录流", "流程"]);
  });

  it("keep the commonest English words when that's all there is", () => {
    expect(searchTerms("the")).toEqual(["the"]);
  });
});

/** Where terms are, as the server reads them: a title, a text, what was said on the record. */
const hit = (terms: string[], r: { title: string; body?: string; said?: string }): SearchHit => {
  const low = (s = "") => s.toLowerCase();
  return {
    title: terms.map((t) => low(r.title).includes(t)),
    body: terms.map((t) => low(r.body).split(t).length - 1),
    said: terms.map((t) => low(r.said).includes(t)),
  };
};
const ranked = (q: string, records: { title: string; body?: string; said?: string }[], total = 200) => {
  const terms = searchTerms(q);
  const scores = searchScores(
    terms,
    records.map((r) => hit(terms, r)),
    total,
  );
  return records
    .map((r, i) => ({ title: r.title, score: scores[i] }))
    .filter((r) => r.score !== null)
    .sort((a, b) => b.score! - a.score!)
    .map((r) => r.title);
};

describe("how search ranks", () => {
  const RECORDS = [
    { title: "Landing: say what Trail does", body: "Mentions Grok bot among the personal agents; the tests pass. 测试都过了。" },
    { title: "[测试 Grok] 请在手机上试一下通过或打回", body: "Grok 的完整流程测试留下的记录。" },
    { title: "Sign in again with Grok", body: "Signing in a second time makes a second agent." },
    { title: "Research how open source projects make money", said: "和 Grok 一样分 team plan 和 personal plan" },
    { title: "测试报告的格式", body: "每条测试写清楚结果。" },
  ];

  it("puts records about the query first, and leaves out ones that only mention it in passing", () => {
    const found = ranked("测试 Grok", RECORDS);
    expect(found[0]).toBe("[测试 Grok] 请在手机上试一下通过或打回");
    expect(found).toContain("测试报告的格式");
    expect(found).not.toContain("Landing: say what Trail does");
  });

  it("keeps the ones in passing when that's all there is", () => {
    const passing = RECORDS.filter((r) => r.title.startsWith("Landing") || r.title.startsWith("Research"));
    expect(ranked("测试 Grok", passing)).toEqual(["Landing: say what Trail does"]);
  });

  it("doesn't fill the tail with old records that say the words once among much else", () => {
    const about = [
      { title: "Search ranks records by relevance", body: "Ranking weighs rarer words more." },
      { title: "Search: the ranking puts titles first" },
    ];
    const passing = Array.from({ length: 8 }, (_, n) => ({
      title: `Old record ${n}`,
      body: `A long note about the landing page. Somewhere it says search once, and later ranking once, among much else ${n}.`,
    }));
    const found = ranked("search ranking", [...passing, ...about]);
    expect(found).toEqual(about.map((r) => r.title));
    // Saying it again and again is about it too.
    const often = { title: "Notes", body: "search ranking: search by ranking, ranking the search, search and ranking again, search ranking" };
    expect(ranked("search ranking", [...passing, ...about, often])).toContain("Notes");
  });

  it("weighs rarer words more, and leaves out records with less than half of what was asked", () => {
    // Grok is on most records here and 测试 on few: a record with only 测试 has more of what was asked.
    const more = ["Grok's rules file", "Grok on a phone", "Grok signs in twice"].map((title) => ({ title }));
    const found = ranked("测试 Grok", [...RECORDS, ...more]);
    expect(found[0]).toBe("[测试 Grok] 请在手机上试一下通过或打回");
    expect(found).toContain("测试报告的格式");
    expect(found).not.toContain("Sign in again with Grok");
    expect(found).not.toContain("Grok on a phone");
  });

  it("finds Chinese words in another order, and doesn't count a pair across a word boundary", () => {
    const records = [{ title: "流程的测试" }, { title: "测试流程" }, { title: "上线流程" }];
    expect(ranked("测试流程", records)).toEqual(["测试流程", "流程的测试"]);
  });

  it("ranks the title above the text, many mentions above one, and the text above what was said", () => {
    const records = [
      { title: "Notes", said: "the checkout broke" },
      { title: "Notes", body: "checkout once" },
      { title: "Notes", body: "checkout, checkout and checkout again: the checkout" },
      { title: "The checkout is slow" },
    ];
    const terms = searchTerms("checkout");
    // Two at a time: beside the title, a mention in passing is left out.
    const pair = (a: number, b: number) =>
      searchScores(
        terms,
        [records[a]!, records[b]!].map((r) => hit(terms, r)),
        100,
      );
    const [title, many] = pair(3, 2);
    expect(title!).toBeGreaterThan(many!);
    const [often, once] = pair(2, 1);
    expect(often!).toBeGreaterThan(once!);
    const [text, said] = pair(1, 0);
    expect(text!).toBeGreaterThan(said!);
    expect(pair(3, 1)[1]).toBeNull();
    // What a person said is what people search for: never left out as in passing.
    expect(pair(3, 0)[1]).not.toBeNull();
  });
});

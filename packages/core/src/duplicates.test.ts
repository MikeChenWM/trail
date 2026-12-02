import { describe, expect, it } from "vitest";
import { textWords, similarOpen } from "./duplicates.ts";

// Open records of a project about agents, as a ledger had them when the check refused new records
// for sharing "agent", "record", "landing" and the like with them.
const OPEN = [
  "What agents put into Trail is good: projects, skills, results and approval notes, checked on real records",
  "A main agent opens a session of its own for each record, where its tool can",
  "A landing page that says what Trail is, in the spirit of Linear's and Multica's",
  "The message an agent hands its person at an approval is in the person's language",
  "Work that isn't code can't reach an approval with nothing to read",
  "A brief is due an update when records moved, not only when they finished",
  "A code project's work that isn't code has a flow of its own, not General",
  "Landing: the headline stays put as the names change, Gemini's mark is its real one, and agents with no session window get their own point",
  "A request no longer writes to the database just to note when its token was last used",
  "Think through how Trail is free and what is paid later, with a local mode and a free cloud",
  "Commits carry an author address made from this computer's name; set a public one before the history goes public",
  "The landing and docs say plainly how data is kept safe: export, deleting an account, tokens kept only as hashes",
  "The site says who makes Trail, so people can judge whom they hand their agents' records and decisions to",
  "Trail works on one computer with no cloud: the desktop app keeps the ledger itself, and moving it to the cloud keeps everything",
  "The duplicate check doesn't stop a record for words every record shares",
  "People see how each agent does: how often it's sent back, how long approvals wait, which kinds of work it handles",
  "Rules a person sets in advance for which steps need them: by project, by agent, by condition",
  "The desktop app can be downloaded by anyone: signed, notarized, on the landing page, updating itself",
  "落地页的中文版换上中文截图",
  "结算快照同时执行的查询从 6 条降到 2 条",
  "桌面端离线时记录先存在本机，联网后补发",
  "设置页切换语言后立刻生效，不用重新登录",
  "导出全部记录为 JSON 和 Markdown",
].map((title) => ({ title }));

const matched = (title: string, open = OPEN) => similarOpen(title, open).map((r) => r.title);

describe("the duplicate check", () => {
  it.each([
    // Each of these was refused for words most records here have.
    "The agent guide and docs can be read without signing in, so people and AI answers can learn Trail from the web",
    "Agent tools record work without relying on the rules alone: hooks in Claude Code and the like, and commits and PRs that fill in what was missed",
    "A record in progress whose agent went quiet says so, sooner than a day, from the session it last moved in",
    "Landing: say clearly what Trail does and why, with content and hierarchy first, not a gallery of every agent",
    "People can see how much each agent costs and where its time went",
    // Chinese that shares common words, not the thing.
    "记录页的中文标题显示不全",
    "落地页加一段价格说明",
    "关口的提问用对方的语言写",
  ])("lets a new record through: %s", (title) => {
    expect(matched(title)).toEqual([]);
  });

  it.each([
    ["The duplicate check ignores words that every record shares", OPEN[14]!.title],
    ["Duplicate check: stop refusing records over common shared words", OPEN[14]!.title],
    ["An approval's message from the agent is written in the person's language", OPEN[3]!.title],
    ["The desktop app is signed and notarized so anyone can download it", OPEN[17]!.title],
    ["Tokens: stop writing last-used time to the database on every request", OPEN[8]!.title],
    ["落地页中文版用中文截图", OPEN[18]!.title],
    ["结算快照并发查询从 6 条减到 2 条", OPEN[19]!.title],
    ["离线时记录存在本机，联网后再补发", OPEN[20]!.title],
  ])("catches the same thing reworded: %s", (title, same) => {
    expect(matched(title)[0]).toBe(same);
  });

  it("weighs what follows a lead-in both titles share, not the lead-in", () => {
    const open = [
      { title: "[Grok 测试] 手机上打回" },
      { title: "[Grok 测试] 中文阶段名在报错里还是英文" },
      { title: "Search: the tail" },
      { title: "【测试】登录按钮" },
    ];
    expect(matched("[Grok 测试] 安装脚本", open)).toEqual([]);
    expect(matched("[Grok 测试] 跟进", open)).toEqual([]);
    expect(matched("Search: Chinese names", open)).toEqual([]);
    expect(matched("【测试】切换语言", open)).toEqual([]);
    // What follows is the same thing: still caught, with or without the lead-in.
    expect(matched("[Grok 测试] 中文阶段名在报错里仍是英文", open)).toEqual([open[1]!.title]);
    expect(matched("中文阶段名在报错里还是英文", open)).toEqual([open[1]!.title]);
    expect(matched("Search: its tail", open)).toEqual([open[2]!.title]);
  });

  it("takes a few words before a colon for a lead-in, not a whole sentence", () => {
    const open = [{ title: "The login button does nothing on the settings page: on Safari" }];
    expect(matched("The login button does nothing on the settings page: on Chrome", open)).toEqual([open[0]!.title]);
  });

  it("puts the closest first and scores from 0 to 1", () => {
    const [first] = similarOpen(OPEN[3]!.title, OPEN);
    expect(first).toMatchObject({ title: OPEN[3]!.title, score: 1 });
  });

  it("in a project of a few records, where nothing says which words are common, compares the words themselves", () => {
    const few = [{ title: "Agents record their work on a project" }, { title: "Export every record as JSON" }];
    expect(matched("Export all records to JSON", few)).toEqual([few[1]!.title]);
    expect(matched("An agent's search is slow", few)).toEqual([]);
    expect(matched("Something new", [])).toEqual([]);
  });

  it("counts what open records say, not only their titles, in how common a word is", () => {
    const open = [
      { title: "Search finds records by their results", body: "agent agent" },
      ...Array.from({ length: 12 }, (_, i) => ({ title: `Other work ${i}`, body: "An agent's search shows it." })),
    ];
    // "search" is in every body: on its own it says little.
    expect(matched("An agent's search is slow", open)).toEqual([]);
    expect(matched("Search finds records by what they produced", open)).toEqual([open[0]!.title]);
  });

  it("finds nothing in a title with no words", () => {
    expect(matched("?!")).toEqual([]);
  });

  it("compares words, not their forms or the commonest English ones", () => {
    expect([...textWords("The agents' records were recorded")]).toEqual(["agent", "record"]);
    expect([...textWords("LCP降到 3.5s")]).toEqual(["lcp", "降到", "3", "5s"]);
  });
});

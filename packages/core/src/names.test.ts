import { describe, expect, it } from "vitest";
import { nameForm, namedChoices, nearName, pickNamed, planMove, templateStages, type Called, type Translations } from "./index";

// What the CLI's locale files say for these (apps/cli/src/catalogs.ts holds the real ones).
const WORDS: Record<string, string[]> = {
  General: ["通用", "一般", "Allgemein"],
  "Needs my call": ["待我拍板", "自分の判断待ち", "Ich entscheide"],
  "Following up": ["跟进中", "フォローアップ中", "Nachfassen"],
  Done: ["已完成", "完了", "Erledigt"],
};
const words: Translations = (name) => WORDS[name] ?? [];
const personal = templateStages("personal");
const projects: Called[] = [
  { key: "general", name: "General" },
  { key: "trail", name: "Trail" },
  { key: "home", name: "家务" },
];
const key = (list: readonly Called[], ref: string, t: Translations = words) => {
  const pick = pickNamed(list, ref, (c) => c, t);
  return "found" in pick ? pick.found.key : "ambiguous" in pick ? pick.ambiguous.map((c) => c.key) : null;
};

describe("a project or a stage answers to its key, its name and its name in the person's language", () => {
  it("takes the key and the name as before", () => {
    expect(key(projects, "general")).toBe("general");
    expect(key(projects, "Trail")).toBe("trail");
    expect(key(personal, "my-call")).toBe("my-call");
    expect(key(personal, "Needs my call")).toBe("my-call");
  });
  it("takes the name Trail gave it in Chinese, Japanese and German", () => {
    expect(key(projects, "通用")).toBe("general");
    expect(key(projects, "一般")).toBe("general");
    expect(key(projects, "allgemein")).toBe("general");
    expect(key(personal, "待我拍板")).toBe("my-call");
    expect(key(personal, "自分の判断待ち")).toBe("my-call");
    expect(key(personal, "Ich entscheide")).toBe("my-call");
    expect(key(personal, "跟进中")).toBe("following-up");
  });
  it("takes a name someone chose as it is, in any script", () => {
    expect(key(projects, "家务")).toBe("home");
    expect(key(projects, " 家务 ")).toBe("home");
  });
  it("doesn't mind case, width or how the words are joined", () => {
    expect(key(projects, "GENERAL")).toBe("general");
    expect(key(projects, "ｇｅｎｅｒａｌ")).toBe("general");
    expect(key(personal, "my call")).toBe("my-call");
    expect(key(personal, "MY_CALL")).toBe("my-call");
    expect(key(personal, "needs　my　call")).toBe("my-call");
    expect(nameForm("Ｆｏｌｌｏｗｉｎｇ－ｕｐ")).toBe("following up");
  });
  it("finds nothing for a name nobody has, nor for an empty one", () => {
    expect(key(projects, "通讯")).toBeNull();
    expect(key(projects, "家务事")).toBeNull();
    expect(key(projects, "  ")).toBeNull();
    expect(key(personal, "待我拍板", () => [])).toBeNull();
  });
  it("takes the forms people write for a name Trail gave: its start, a word more, a character off", () => {
    expect(key(personal, "跟进")).toBe("following-up");
    expect(key(personal, "等我拍板")).toBe("my-call");
    expect(key(personal, "已完成了")).toBe("done");
    expect(key(projects, "通用的")).toBe("general");
    expect(nearName("不会做", "不做")).toBe(true);
    expect(nearName("未完成", "已完成")).toBe(false);
    expect(nearName("不做", "做了")).toBe(false);
    expect(nearName("home", "homework")).toBe(false);
    expect(nearName("needs", "needs my call")).toBe(true);
  });
  it("lets a name someone chose win over the name Trail gave another", () => {
    const both: Called[] = [...projects, { key: "shared", name: "通用" }];
    expect(key(both, "通用")).toBe("shared");
    expect(key(both, "General")).toBe("general");
  });
  it("refuses a name two answer to, so the caller lists them", () => {
    const twice: Translations = (name) => (name === "Done" || name === "Verified" ? ["完成"] : []);
    const wf: Called[] = [
      { key: "done", name: "Done" },
      { key: "verified", name: "Verified" },
    ];
    expect(key(wf, "完成", twice)).toEqual(["done", "verified"]);
    expect(key(wf, "verified", twice)).toBe("verified");
  });
  it("lists the choices by key, with the name where it reads differently", () => {
    expect(namedChoices(projects)).toBe("general, trail, home (家务)");
    expect(namedChoices(personal.slice(1, 3))).toBe("following-up, my-call (Needs my call)");
  });
});

describe("a move", () => {
  it("names the stages it could have meant when none answers", () => {
    const plan = planMove(personal, "following-up", { action: "move", to: "nope" }, "agent", "Which one?");
    expect(plan).toEqual(expect.objectContaining({ ok: false, code: "unknown_stage", message: expect.stringContaining("my-call (Needs my call)") }));
  });
  it("takes a stage by its name in any case or width", () => {
    expect(planMove(personal, "todo", { action: "move", to: "ＦＯＬＬＯＷＩＮＧ ＵＰ" }, "agent")).toEqual(
      expect.objectContaining({ ok: true, to: expect.objectContaining({ key: "following-up" }) }),
    );
  });
});

import { BUILT_IN_NAMES, pickNamed, templateStages } from "@trail/core";
import { describe, expect, it } from "vitest";
import { namesFor } from "./catalogs.ts";

describe("the names Trail gave things, in each language", () => {
  it("are what the person's screens call them", () => {
    expect(namesFor("Needs my call")).toEqual(expect.arrayContaining(["待我拍板", "自分の判断待ち", "Necesita mi decisión"]));
    expect(namesFor("General")).toEqual(expect.arrayContaining(["通用", "一般", "일반"]));
  });
  it("are nothing for a name someone chose", () => {
    expect(namesFor("Groceries")).toEqual([]);
  });
  it("name no two stages of a template alike in any language", () => {
    for (const id of ["engineering", "release", "publishing", "personal"] as const) {
      const wf = templateStages(id);
      for (const s of wf)
        for (const n of namesFor(s.name)) {
          const pick = pickNamed(wf, n, (x) => x, namesFor);
          expect("found" in pick && pick.found.key, `${id}: ${n}`).toBe(s.key);
        }
    }
  });
  it("answer to the forms people write for them, not only the names as the screens have them", () => {
    const key = (wf: readonly { key: string; name: string }[], ref: string) => {
      const pick = pickNamed(wf, ref, (x) => x, namesFor);
      return "found" in pick ? pick.found.key : null;
    };
    const personal = templateStages("personal");
    expect(key(personal, "跟进")).toBe("following-up");
    expect(key(personal, "等我拍板")).toBe("my-call");
    expect(key(personal, "不会做")).toBe("wont-do");
    expect(key(personal, "不做了")).toBe("wont-do");
    expect(key(personal, "完成")).toBe("done");
    expect(key(personal, "已完成了")).toBe("done");
    expect(key(personal, "待办事项")).toBe("todo");
    expect(key(personal, "Following")).toBe("following-up");
    expect(key(personal, "folowing up")).toBe("following-up");
    const engineering = templateStages("engineering");
    expect(key(engineering, "已交付")).toBe("shipped");
    expect(key(engineering, "Shipped")).toBe("shipped");
    expect(key(engineering, "进行")).toBe("in-progress");
    expect(key(engineering, "不会做")).toBe("wont-do");
    const general = [
      { key: "general", name: "General" },
      { key: "trail", name: "Trail" },
    ];
    expect(key(general, "通用项目")).toBe("general");
    expect(key(general, "General project")).toBe("general");
    // Not the opposite, not a word that only starts the same, not a name someone chose.
    expect(key(personal, "未完成")).toBeNull();
    expect(key(personal, "做")).toBeNull();
    expect(key(personal, "Do")).toBeNull();
    expect(key(general, "通讯")).toBeNull();
    expect(key(general, "trail-cli")).toBeNull();
    expect(key(general, "Gen")).toBeNull();
  });
  it("never take a near form of one stage's name for another stage", () => {
    for (const id of ["engineering", "release", "publishing", "personal"] as const) {
      const wf = templateStages(id);
      for (const s of wf)
        for (const n of [s.name, ...namesFor(s.name)]) {
          const cs = [...n];
          const forms = [cs.slice(0, Math.ceil(cs.length / 2)).join(""), cs.slice(0, -1).join(""), `${n}了`, cs.slice(1).join("")];
          for (const f of forms) {
            const pick = pickNamed(wf, f, (x) => x, namesFor);
            if ("found" in pick) expect(pick.found.key, `${id}: ${f} (from ${n})`).toBe(s.key);
          }
        }
    }
  });
  it("cover every name Trail gives", () => {
    expect([...BUILT_IN_NAMES].filter((n) => !namesFor(n).length)).toEqual([]);
  });
});

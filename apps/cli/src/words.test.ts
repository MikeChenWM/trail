import { afterEach, describe, expect, it } from "vitest";
import { namesIn, showNames, shownName, speakTo } from "./words.ts";

describe("the names Trail gave, as the person's screens have them", () => {
  afterEach(() => speakTo(true, null));

  it("show in an agent's text in its person's language, while the rest stays English", () => {
    speakTo(true, "zh-CN");
    const res = {
      items: [
        {
          key: "T-1",
          kind_name: "Task",
          stage: { key: "my-call", name: "Needs my call", type: "waiting" },
          project: { slug: "general", name: "General" },
          actions: [{ action: "approve", to: { key: "done", name: "Done" } }],
        },
        { key: "T-2", kind_name: "Groceries", stage: { key: "todo", name: "Todo" }, project: { slug: "home", name: "Home" } },
      ],
    };
    showNames(res);
    expect(res.items[0]).toMatchObject({
      kind_name: "任务",
      stage: { name: "待我拍板" },
      project: { name: "通用" },
      actions: [{ to: { name: "已完成" } }],
    });
    // Names someone chose stay as they are.
    expect(res.items[1]).toMatchObject({ kind_name: "Groceries", stage: { name: "待办" }, project: { name: "Home" } });
    expect(namesIn('No stage "跟进" in Trail. Stages: todo (Todo), following-up (Following up), my-call (Needs my call).')).toBe(
      'No stage "跟进" in Trail. Stages: todo (待办), following-up (跟进中), my-call (待我拍板).',
    );
    expect(namesIn('This record awaits approval at "Needs my call": a person approves it (or not).')).toBe(
      'This record awaits approval at "待我拍板": a person approves it (or not).',
    );
  });

  it("stay as stored where the person's language isn't known, or is English", () => {
    speakTo(true, null);
    expect(shownName("Needs my call")).toBe("Needs my call");
    speakTo(true, "en");
    const stage = { key: "my-call", name: "Needs my call" };
    showNames(stage);
    expect(stage.name).toBe("Needs my call");
  });
});

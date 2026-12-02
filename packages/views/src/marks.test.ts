// A project's mark looks the same in a picture an agent shows as in the app: the colors `trail project icon
// --save` draws with are the app's own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_COLORS, PROJECT_HEX } from "@trail/core";
import { expect, it } from "vitest";

it("draws marks in the app's colors", () => {
  const css = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");
  for (const c of PROJECT_COLORS) {
    const said = [...css.matchAll(new RegExp(`--p-${c}: (#\\w+);`, "g"))].map((m) => m[1]);
    const { light, dark } = PROJECT_HEX[c];
    expect(said, c).toEqual([light, dark, dark]);
  }
});

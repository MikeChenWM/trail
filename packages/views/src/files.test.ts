import { describe, expect, it } from "vitest";
import { pixelRatio } from "./pdf";
import { csvRows } from "./Result";

describe("a CSV as a table", () => {
  it("keeps commas, lines and quotes inside quotes", () => {
    expect(csvRows('name,note\r\n"Lin, C","said ""yes""\nthen left"\n\nMia,\n')).toEqual([
      ["name", "note"],
      ["Lin, C", 'said "yes"\nthen left'],
      ["Mia", ""],
    ]);
  });
});

describe("how sharp a PDF page is drawn", () => {
  it("uses the screen's own sharpness while the page is small enough", () => {
    expect(pixelRatio(800, 1000, 2)).toBe(2);
  });
  it("draws a huge page with fewer pixels so a phone keeps its memory", () => {
    const r = pixelRatio(3000, 4000, 3);
    expect(r).toBeLessThan(1);
    expect(3000 * 4000 * r * r).toBeLessThanOrEqual(8_000_000 + 1);
  });
});

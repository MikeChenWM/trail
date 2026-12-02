// The app never puts itself at `/`: on the cloud that address is the landing's, which sends someone signed in on
// to the app's home.
import { describe, expect, it } from "vitest";
import { read, sources, withoutComments } from "./files.ts";

describe("the app", () => {
  it("never puts itself at /", () => {
    const at = /(?:replaceState|pushState)\([^)]*,\s*"\/"\)|href="\/"|href=\{"\/"\}/;
    const offenders = sources("packages/views/src").filter((f) => at.test(withoutComments(read(f))));
    expect(offenders).toEqual([]);
  });
});

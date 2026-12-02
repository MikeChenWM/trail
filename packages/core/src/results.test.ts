import { describe, expect, it } from "vitest";
import {
  safeFileName,
  MAX_FILE_BYTES,
  MAX_RESULT,
  MAX_STORED_BYTES,
  resultFileType,
  storedProblem,
  changesLeftOut,
  excerpt,
  fileBytes,
  fileProblem,
  linkInput,
  repoId,
  resultInput,
  transitionInput,
} from "./index";

describe("files of a result", () => {
  const html = (body: string) => fileProblem({ name: "r.html", type: "html", body });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  it.each([
    "<!doctype html><h1>Costs</h1><style>b{background:url(#g)}</style><a href='https://a.co'>source</a>",
    '<p>x</p><img src="data:image/png;base64,iVBORw0KGgo=" alt="a">',
    '<svg><defs><g id="a"/></defs><use href="#a"/></svg>',
    "<p>Set src=https://a.co in the script tag, &lt;script&gt;</p>",
  ])("takes a page that stands on its own: %s", (body) => expect(html(body)).toBeNull());

  it.each([
    ["<script>1</script>", /script/],
    ["<p>x</p><SCRIPT src=a.js></SCRIPT>", /script/],
    ['<img src="chart.png">', /chart\.png/],
    ["<img alt=x src=https://a.co/x.png>", /outside/],
    ['<image href="https://a.co/x.png"/>', /outside/],
    ['<iframe src="https://a.co"></iframe>', /outside/],
    ['<link rel="stylesheet" href="https://a.co/x.css">', /outside/],
    ['<style>@import "https://a.co/x.css";</style>', /outside/],
    ["<style>b{background:url( 'https://a.co/x.png')}</style>", /outside/],
    ["just words", /isn't HTML/],
  ])("refuses %s", (body, why) => expect(html(body)).toMatch(why));

  it("checks that an image is what its name says", () => {
    expect(fileProblem({ name: "a.png", type: "png", body: png })).toBeNull();
    expect(fileProblem({ name: "a.jpg", type: "jpeg", body: png })).toMatch(/isn't a JPEG/);
    expect(fileProblem({ name: "a.png", type: "png", body: "iVBORw0KGgo<b>" })).toMatch(/isn't a PNG/);
    expect(fileProblem({ name: "a.svg", type: "png", body: png })).toMatch(/doesn't end/);
    expect(fileProblem({ name: "..", type: "png", body: png })).toMatch(/doesn't end/);
  });

  it("stores what it can show, by what it is and not only by its name", () => {
    const head = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    const mp4 = head("\0\0\0\x18ftypmp42");
    expect(storedProblem("a.mp4", mp4, 100)).toBeNull();
    expect(storedProblem("a.mov", head("\0\0\0\x14ftypqt  "), 100)).toBeNull();
    expect(storedProblem("a.webm", head("\x1a\x45\xdf\xa3"), 100)).toBeNull();
    expect(storedProblem("a.pdf", head("%PDF-1.7"), 100)).toBeNull();
    expect(storedProblem("a.csv", head("a,b\n1,2"), 100)).toBeNull();
    expect(storedProblem("notes.md", head("# x"), 100)).toBeNull();
    expect(storedProblem("a.pdf", head("<html><script>"), 100)).toMatch(/isn't a PDF/);
    expect(storedProblem("a.mp4", head("%PDF-1.7"), 100)).toMatch(/isn't a MP4/);
    expect(storedProblem("a.csv", head("a\0b"), 100)).toMatch(/isn't text/);
    expect(storedProblem("a.html", head("<p>"), 100)).toMatch(/page goes with the result/);
    expect(storedProblem("a.exe", head("MZ"), 100)).toMatch(/Trail stores/);
    expect(storedProblem("a.mp4", mp4, MAX_STORED_BYTES + 1)).toMatch(/holds 50 MB/);
    expect(storedProblem("a.mp4", mp4, 0)).toMatch(/empty/);
    expect(["a.JPG", "b.htm", "c.md", "d.svg", "e"].map(resultFileType)).toEqual(["jpeg", "html", "txt", null, null]);
    // what git writes is text too: an agent showing its changes attaches them as a file
    expect(["changes.diff", "0001-fix.PATCH"].map(resultFileType)).toEqual(["txt", "txt"]);
    expect(storedProblem("changes.diff", head("diff --git a/x b/x\n"), 100)).toBeNull();
    expect(storedProblem("changes.patch", head("a\0b"), 100)).toMatch(/isn't text/);
  });

  it("counts bytes, not characters", () => {
    expect(fileBytes({ type: "html", body: "报a" })).toBe(4);
    expect(fileBytes({ type: "png", body: "AAAA" })).toBe(3);
    expect(fileBytes({ type: "png", body: "AAA=" })).toBe(2);
    expect(html("<p>" + "报".repeat(MAX_FILE_BYTES / 3))).toMatch(/1 MB/);
  });

  it("takes one page and ten files", () => {
    const image = (i: number) => ({ name: `${i}.png`, type: "png" as const, body: png });
    const ok = (files: unknown) => resultInput.safeParse({ body: "x", files }).success;
    expect(ok([...Array(10).keys()].map(image))).toBe(true);
    expect(ok([...Array(11).keys()].map(image))).toBe(false);
    expect(ok([image(1), image(1)])).toBe(false);
    expect(ok(["a", "b"].map((n) => ({ name: `${n}.html`, type: "html", body: "<p>x</p>" })))).toBe(false);
    expect(ok([{ name: "../a.png", type: "png", body: png }])).toBe(false);
  });

  it("is quick on a big page", () => {
    const start = performance.now();
    html(`<p>${"<img alt='x' ".repeat(60_000)}`);
    html(`<img alt="${" a=b".repeat(200_000)}">`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("links", () => {
  it.each(["https://a.co/x", "http://localhost:3000/r", "HTTPS://A.co"])("takes %s", (url) => {
    expect(linkInput.safeParse({ url }).success).toBe(true);
    expect(transitionInput.safeParse({ action: "move", url }).success).toBe(true);
    expect(resultInput.safeParse({ body: "x", url }).success).toBe(true);
  });
  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,hi", "file:///Users/me/r.html", "/Users/me/r.md", "trail://item/T-1"])(
    "refuses %s",
    (url) => {
      expect(linkInput.safeParse({ url }).success).toBe(false);
      expect(transitionInput.safeParse({ action: "move", url }).success).toBe(false);
      expect(resultInput.safeParse({ body: "x", url }).success).toBe(false);
    },
  );
});

describe("resultInput", () => {
  it("has room for a long report, and no more", () => {
    expect(resultInput.safeParse({ body: "报".repeat(MAX_RESULT) }).success).toBe(true);
    expect(resultInput.safeParse({ body: "报".repeat(MAX_RESULT + 1) }).success).toBe(false);
  });
  it("refuses an empty one", () => expect(resultInput.safeParse({ body: " \n" }).success).toBe(false));
});

describe("excerpt", () => {
  it("keeps a short text whole", () => expect(excerpt("# Done\n\nAll of it.")).toBe("# Done\n\nAll of it."));
  it("cuts where a block ends", () => {
    const first = "a".repeat(300);
    expect(excerpt(`${first}\n\n${"b".repeat(600)}`)).toBe(first);
  });
  it("else where a line ends, so a table row stays whole", () => {
    const row = `| ${"x".repeat(96)} |\n`;
    expect(
      excerpt(row.repeat(10))
        .split("\n")
        .every((l) => l === row.trim()),
    ).toBe(true);
  });
  // What agents read is never cut into a half sentence (design.md, Product principles 7).
  it("ends a long paragraph where a sentence ends, never inside one", () => {
    const sentence = (n: number) => `Sentence ${n} says ${"something ".repeat(8)}whole.`;
    const para = Array.from({ length: 12 }, (_, i) => sentence(i + 1)).join(" ");
    const start = excerpt(para);
    expect(start.endsWith("whole.")).toBe(true);
    expect(para.startsWith(start)).toBe(true);
    expect(start).not.toContain("…");
  });
  it("in Chinese too", () => {
    const para = "\u8fd9\u4e00\u53e5\u8bdd\u8bf4\u5b8c\u6574\u3002".repeat(150);
    expect(excerpt(para).endsWith("\u3002")).toBe(true);
  });
  it("reaches past the length for the end of the sentence it's in", () => {
    const long = `${"word ".repeat(150)}end.`;
    expect(excerpt(`${long} ${"more ".repeat(100)}`)).toBe(long);
  });
  it("keeps one long line with no end in sight whole, never through a character", () => {
    const line = `${"a".repeat(499)}😀${"b".repeat(400)}`;
    expect(excerpt(line)).toBe(line);
  });
  it("knows a start read from a longer text isn't all of it", () => {
    const sentence = `${"word ".repeat(60)}end.`;
    const read = `${sentence} ${sentence} ${sentence}`;
    expect(excerpt(read, 500, 10_000)).toBe(sentence);
  });
});

describe("repoId", () => {
  it.each(["git@github.com:acme/app.git", "https://github.com/acme/app", "https://token@github.com/acme/app.git/", "ssh://git@github.com/acme/app.git"])(
    "%s",
    (r) => expect(repoId(r)).toBe("github.com/acme/app"),
  );
});

describe("changesLeftOut", () => {
  const m = { from: "active", to: "waiting", hasResult: false, code: true } as const;
  it("keeps a move's own changes", () => {
    expect(changesLeftOut(m)).toBeNull();
    expect(changesLeftOut({ ...m, from: "todo" })).toBeNull(); // recorded late, straight to the approval
    expect(changesLeftOut({ ...m, repo: "git@github.com:Acme/app.git", projectRepo: "github.com/acme/app" })).toBeNull();
    expect(changesLeftOut({ ...m, repo: "github.com/acme/app", projectRepo: "acme/app" })).toBeNull();
    expect(changesLeftOut({ ...m, projectRepo: "github.com/acme/app" })).toBeNull(); // a checkout with no remote: can't tell
  });
  it("leaves out what isn't the record's work", () => {
    expect(changesLeftOut({ ...m, from: "todo", to: "active" })).toMatch(/starting/);
    expect(changesLeftOut({ ...m, hasResult: true })).toMatch(/result/);
    expect(changesLeftOut({ ...m, code: false })).toMatch(/code/);
    expect(changesLeftOut({ ...m, repo: "github.com/acme/other", projectRepo: "github.com/acme/app" })).toMatch(/acme\/other.*acme\/app/);
    expect(changesLeftOut({ ...m, repo: "github.com/x/bigapp", projectRepo: "app" })).not.toBeNull(); // a name is a whole segment
  });
  it("leaves out a checkout with nothing committed and only new files git doesn't track", () => {
    const stray = { commits: 0, file_count: 1, files: [{ untracked: true }] };
    expect(changesLeftOut({ ...m, changes: stray })).toMatch(/untrack|track/);
    expect(changesLeftOut({ ...m, changes: { ...stray, commits: 1 } })).toBeNull();
    expect(changesLeftOut({ ...m, changes: { commits: 0, file_count: 2, files: [{ untracked: true }, {}] } })).toBeNull(); // an edit is work
    expect(changesLeftOut({ ...m, changes: { ...stray, file_count: 400 } })).toBeNull(); // more than the list holds: can't tell
    expect(changesLeftOut({ ...m, changes: stray, asked: true })).toBeNull();
  });
  it("keeps a checkout with nothing in it at all: its head still says where the work is", () =>
    expect(changesLeftOut({ ...m, changes: { commits: 0, file_count: 0, files: [] } })).toBeNull());
  it("takes the agent's word for it, except when work is only starting", () => {
    expect(changesLeftOut({ ...m, hasResult: true, code: false, asked: true })).toBeNull();
    expect(changesLeftOut({ ...m, from: "todo", to: "active", asked: true })).not.toBeNull();
  });
});

describe("safeFileName", () => {
  it("keeps an ordinary name", () => expect(safeFileName("report v2.pdf")).toBe("report v2.pdf"));
  it("swaps what Windows refuses", () => {
    expect(safeFileName('a:b*c?"d<e>f|g.png')).toBe("a_b_c__d_e_f_g.png");
    expect(safeFileName("back\\slash.txt")).toBe("back_slash.txt");
    expect(safeFileName("notes.")).toBe("notes");
    expect(safeFileName("CON")).toBe("_CON");
    expect(safeFileName("aux.txt")).toBe("_aux.txt");
    expect(safeFileName("com1.log")).toBe("_com1.log");
    expect(safeFileName("console.log")).toBe("console.log");
    expect(safeFileName("...")).toBe("file");
  });
});

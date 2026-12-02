// Reading what agents wrote: the part that asks, and the web addresses in plain text.

// "Your call:" as people's agents write it, in English and in Chinese, however the colon is typed or the
// label set in bold. The rest of what's in the note came before it.
const ASK = /\**(?:\byour call|(?:\u9700\u8981|\u8981)?\u4f60\u6765?\u51b3?\u5b9a\u7684?)\**\s*[:\uff1a]\**\s*/giu;
/** A label the guide gives the other two parts: what follows it isn't the ask. */
const OTHER =
  /\n\s*[-*]?\s*\**(?:found|not checked|\u53d1\u73b0|\u67e5\u5230|\u6ca1\u67e5|\u6ca1\u6709\u67e5|\u672a\u6838\u5bf9)[^\n:\uff1a]{0,12}\**\s*[:\uff1a]/iu;

/** What a note asks of the person: what follows "Your call", else all of it. On one line. */
export function askOf(note: string | null | undefined): string {
  const text = note ?? "";
  const at = [...text.matchAll(ASK)].at(-1);
  let ask = at ? text.slice(at.index + at[0].length) : text;
  if (at) ask = ask.slice(0, OTHER.exec(ask)?.index ?? ask.length);
  if (!ask.trim()) ask = text;
  return ask.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
}

/** Plain text as pieces, the web addresses told apart. What ends a sentence isn't part of an address. */
export function splitLinks(text: string): { text: string; url?: true }[] {
  const out: { text: string; url?: true }[] = [];
  let from = 0;
  for (const m of text.matchAll(/\bhttps?:\/\/[!-~]{1,2000}/gi)) {
    let url = m[0].replace(/["'<>`].*$/, "");
    for (let before = ""; before !== url; ) {
      before = url;
      url = url.replace(/[.,;:!?*_~|\\]+$/, "");
      for (const [open, shut] of ["()", "[]", "{}"] as const)
        if (url.endsWith(shut!) && url.split(shut!).length > url.split(open!).length) url = url.slice(0, -1);
    }
    if (!/^https?:\/\/[^/]/i.test(url)) continue;
    if (m.index > from) out.push({ text: text.slice(from, m.index) });
    out.push({ text: url, url: true });
    from = m.index + url.length;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

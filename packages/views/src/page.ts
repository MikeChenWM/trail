// Makes an HTML page an agent wrote safe to show inside trail: no scripts, no network, nothing to
// navigate to. Three layers, any one of which would do: what's dangerous is taken out here, the page's
// own policy blocks every request, and the frame it opens in (Result.tsx) allows no scripts.

const POLICY = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'";

const GONE =
  "script, noscript, template, iframe, frame, frameset, object, embed, applet, portal, link, base, meta, animate[attributeName$=href i], set[attributeName$=href i]";
/** Attributes that load or lead somewhere: kept only for what's inside the page. */
const ADDRESSES = new Set([
  "href",
  "xlink:href",
  "src",
  "srcset",
  "action",
  "formaction",
  "ping",
  "background",
  "poster",
  "data",
  "cite",
  "longdesc",
  "manifest",
  "srcdoc",
]);

export function safePage(html: string): string {
  // A parsed document is inert: nothing in it runs or loads.
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(GONE).forEach((e) => e.remove());
  for (const e of doc.querySelectorAll("*")) {
    for (const a of [...e.attributes]) {
      const name = a.name.toLowerCase();
      const value = a.value.trim();
      const inside = value.startsWith("#") || (/^data:image\//i.test(value) && !/^a(rea)?$/i.test(e.localName));
      if (name.startsWith("on") || name === "target" || name === "autofocus" || (ADDRESSES.has(name) && !inside)) e.removeAttribute(a.name);
    }
  }
  const add = (tag: string, attrs: Record<string, string>) => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    doc.head.prepend(e);
  };
  // "#section" stays in the page instead of resolving against Trail's address.
  add("base", { href: "about:srcdoc" });
  add("meta", { name: "viewport", content: "width=device-width, initial-scale=1" });
  add("meta", { "http-equiv": "Content-Security-Policy", content: POLICY });
  add("meta", { charset: "utf-8" });
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

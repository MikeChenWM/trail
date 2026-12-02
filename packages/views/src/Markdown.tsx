// Reads Markdown and shows it, for results an agent wrote. The text becomes React elements, never HTML:
// markup in it shows as text, images as links (so nothing loads from elsewhere), and only web
// addresses can be clicked. Reading only; nothing here edits.
import { Fragment, useMemo, type ReactNode } from "react";
import type { Definition, Nodes, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { ExternalLink } from "./ui";
import { t } from "./i18n";

type Definitions = Map<string, Definition>;

function parse(text: string): { root: Root; defs: Definitions } {
  const root = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const defs: Definitions = new Map();
  const collect = (n: Nodes) => {
    if (n.type === "definition" && !defs.has(n.identifier)) defs.set(n.identifier, n);
    if ("children" in n) n.children.forEach(collect);
  };
  collect(root);
  return { root, defs };
}

const HEADING = ["h2", "h3", "h4", "h5", "h6", "h6"] as const;

function show(nodes: readonly Nodes[], defs: Definitions, tight = false): ReactNode[] {
  return nodes.map((n, i) => <Fragment key={i}>{one(n, defs, tight)}</Fragment>);
}

const link = (url: string | undefined, label: ReactNode) => (url ? <ExternalLink url={url}>{label}</ExternalLink> : label);

function one(n: Nodes, defs: Definitions, tight: boolean): ReactNode {
  const inside = () => ("children" in n ? show(n.children as RootContent[], defs) : null);
  switch (n.type) {
    case "paragraph":
      return tight ? inside() : <p>{inside()}</p>;
    case "heading": {
      const H = HEADING[n.depth - 1]!;
      return <H>{inside()}</H>;
    }
    case "text":
    case "html":
      return n.value;
    case "emphasis":
      return <em>{inside()}</em>;
    case "strong":
      return <strong>{inside()}</strong>;
    case "delete":
      return <del>{inside()}</del>;
    case "inlineCode":
      return <code>{n.value}</code>;
    case "code":
      return (
        <pre>
          <code>{n.value}</code>
        </pre>
      );
    case "blockquote":
      return <blockquote>{inside()}</blockquote>;
    case "thematicBreak":
      return <hr />;
    case "break":
      return <br />;
    case "list":
      return n.ordered ? <ol start={n.start ?? 1}>{inside()}</ol> : <ul>{inside()}</ul>;
    case "listItem":
      return (
        <li className={n.checked == null ? undefined : "check"}>
          {n.checked != null && <input type="checkbox" checked={n.checked} disabled readOnly />}
          {show(n.children, defs, !n.spread)}
        </li>
      );
    case "table": {
      const [head, ...rows] = n.children;
      const align = (i: number) => n.align?.[i] ?? undefined;
      return (
        <div className="md-table">
          <table>
            <thead>
              <tr>
                {head?.children.map((c, i) => (
                  <th key={i} className={align(i)}>
                    {show(c.children, defs)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, j) => (
                <tr key={j}>
                  {r.children.map((c, i) => (
                    <td key={i} className={align(i)}>
                      {show(c.children, defs)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "link":
      return link(n.url, inside());
    case "linkReference":
      return link(defs.get(n.identifier)?.url, inside());
    case "image":
      return link(n.url, n.alt || t("image"));
    case "imageReference":
      return link(defs.get(n.identifier)?.url, n.alt || t("image"));
    case "footnoteReference":
      return <sup>{n.label ?? n.identifier}</sup>;
    case "footnoteDefinition":
      return (
        <div className="md-note">
          <sup>{n.label ?? n.identifier}</sup>
          <div>{inside()}</div>
        </div>
      );
    default:
      return null;
  }
}

export function Markdown({ text }: { text: string }) {
  const { root, defs } = useMemo(() => parse(text), [text]);
  return <div className="md">{show(root.children, defs)}</div>;
}

// The capture card, opened by C or the sidebar's button. While the server can't be reached, what's captured waits on
// this device and goes out once it answers (outbox.ts, the same policy as the CLI's). One the server refused opens
// here again with why: capturing sends it again, closing drops it.
import { useRef, useState } from "react";
import { PRIORITIES, type Kind, type Priority, type Project } from "@trail/core";
import { api, shownError } from "./api";
import { forgetCapture, keepCapture, waitsOffline, type WaitingCapture } from "./outbox";
import { Icon } from "./icons";
import { KindDot, PRIORITY_LABEL, PriorityIcon, ProjectMark } from "./ui";
import { list, named, rich, t } from "./i18n";

export interface CaptureCardProps {
  projects: Project[];
  initialProject?: string;
  /** Whose device this is: what's captured offline waits here under them. */
  meId?: string;
  /** A capture the server refused, opened again with why. */
  kept?: WaitingCapture | null;
  /** `dropped`: a refused capture the person closed. */
  onClose: (dropped?: boolean) => void;
  /** `open`: the person pressed ⌘↵ and wants to see the record. */
  onCreated: (item: { number: number; key: string }, open: boolean) => void;
  /** The server couldn't be reached: it waits on this device (`already`: the same one waited). */
  onKept: (already: boolean) => void;
}

export function CaptureCard({ projects, initialProject, meId, kept, onClose, onCreated, onKept }: CaptureCardProps) {
  const was = kept?.input;
  const [title, setTitle] = useState(was?.title ?? "");
  const [body, setBody] = useState(was?.body ?? "");
  // What it is comes from the chosen project's kinds; its first kind until someone picks another.
  const [picked, setKind] = useState<Kind | null>(was?.kind ?? null);
  const [priority, setPriority] = useState<Priority>(was?.priority ?? "P2");
  const [chosen, setProject] = useState(was?.project ?? initialProject);
  const [err, setErr] = useState<string | null>(kept?.refused ?? null);
  const [busy, setBusy] = useState(false);
  // What was last sent, and under which idempotency key, so a retry can never save it twice.
  const sent = useRef<{ key: string; as: string }>(undefined);
  const close = () => {
    // A refused capture closed is dropped, as `trail outbox drop` does.
    if (kept && meId) void forgetCapture(meId, kept.input.key);
    onClose(!!kept);
  };
  const project = chosen ?? projects.find((p) => p.is_default)?.slug ?? projects[0]?.slug;
  const current = projects.find((p) => p.slug === project);
  const kinds = current?.kinds?.length ? current.kinds : [{ key: "task", name: "Task" }];
  const kind = picked && kinds.some((k) => k.key === picked) ? picked : kinds[0]!.key;
  const typed = !!(title.trim() || body.trim());
  const first = useRef<HTMLInputElement>(null);
  function clear() {
    setTitle("");
    setBody("");
    setKind(null);
    setPriority("P2");
    setProject(initialProject);
    setErr(null);
    first.current?.focus();
  }

  async function submit(open: boolean) {
    if (!title.trim() || busy) return;
    setBusy(true);
    setErr(null);
    // The same again has the same key, so a save that went through unheard isn't made twice; anything else is another.
    const as = JSON.stringify([title, body, kind, priority, project]);
    if (sent.current?.as !== as) sent.current = { key: crypto.randomUUID(), as };
    const input = { kind, title, body, priority, project, key: sent.current.key };
    try {
      const item = await api.create(input);
      if (kept && meId) await forgetCapture(meId, kept.input.key);
      onCreated(item, open);
    } catch (e) {
      if (meId && waitsOffline(e)) {
        if (kept) await forgetCapture(meId, kept.input.key);
        onKept(!(await keepCapture(meId, input)));
      } else setErr(shownError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="dialog wide"
      role="dialog"
      aria-label={t("Capture a record")}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit(true);
      }}
    >
      <div className="cap-head">
        {projects.length > 1 ? (
          <label className="chip">
            {current && <ProjectMark slug={current.slug} name={current.name} small />}
            <select className="chip-select" aria-label={t("Project")} value={project} onChange={(e) => setProject(e.target.value)}>
              {projects.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {named(p.name)}
                </option>
              ))}
            </select>
            <Icon name="chevron-down" size={10} />
          </label>
        ) : (
          current && (
            <span className="chip">
              <ProjectMark slug={current.slug} name={current.name} small />
              {named(current.name)}
            </span>
          )
        )}
        <Icon name="chevron-right" size={12} />
        <span className="cap-label">{t("New record")}</span>
      </div>
      <div className="cap-fields">
        <input
          ref={first}
          autoFocus
          className="cap-title"
          aria-label={t("Title")}
          placeholder={t("What needs doing, or an idea")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && !e.metaKey && !e.ctrlKey && void submit(false)}
        />
        <textarea
          className="cap-body"
          aria-label={t("Details")}
          rows={3}
          placeholder={t("Details, or what done looks like (optional)")}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      {err && <p className="error cap-error">{err}</p>}
      <div className="cap-foot">
        <button
          className="chip"
          onClick={() => setKind(kinds[(kinds.findIndex((k) => k.key === kind) + 1) % kinds.length]!.key)}
          data-tip={t("Kind: {kinds}", { kinds: list(kinds.map((k) => named(k.name))) })}
        >
          <KindDot kind={kind} />
          {named(kinds.find((k) => k.key === kind)?.name ?? kind)}
        </button>
        <label className="chip">
          <PriorityIcon p={priority} />
          <select className="chip-select" aria-label={t("Priority")} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(PRIORITY_LABEL[p])}
              </option>
            ))}
          </select>
        </label>
        <div className="grow" />
        {typed && (
          <button className="btn ghost" disabled={busy} onClick={clear}>
            {t("Clear")}
          </button>
        )}
        <span className="hint keys cap-open">{rich("{keys} capture and open", { keys: <kbd>⌘↵</kbd> })}</span>
        <button className="btn primary" disabled={busy || !title.trim()} onClick={() => void submit(false)}>
          {t("Capture")} <kbd>↵</kbd>
        </button>
      </div>
    </div>
  );
}

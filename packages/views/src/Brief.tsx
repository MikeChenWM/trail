// What a project is for, where it has got to and what was decided: kept up by agents, read here.
import { useEffect, useState } from "react";
import type { Brief, Project } from "@trail/core";
import { api, shownError } from "./api";
import { local } from "./local";
import { named, rich, t } from "./i18n";
import { Markdown } from "./Markdown";
import { Sheet, Time, VersionSwitch } from "./ui";

export function BriefSheet({ project, meId, onClose }: { project: Project; meId: string | undefined; onClose: () => void }) {
  const { slug } = project;
  const latest = project.brief?.rev ?? 1;
  /** The version asked for; null follows the newest. */
  const [picked, setPicked] = useState<number | null>(null);
  const rev = picked ?? latest;
  const [brief, setBrief] = useState<Brief | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setErr(null);
    (async () => {
      const key = `brief:${slug}:${rev}`;
      const saved = meId ? await local.read<Brief>(meId, key) : undefined;
      const b = saved ?? (await api.brief(slug, rev));
      if (meId && !saved) void local.write(meId, key, b);
      if (!stale) setBrief(b);
    })().catch((e: Error) => !stale && (setBrief(null), setErr(shownError(e))));
    return () => {
      stale = true;
    };
  }, [slug, rev, meId]);
  return (
    <Sheet
      label={t("About {project}", { project: named(project.name) })}
      title={named(project.name)}
      icon="doc"
      onClose={onClose}
      actions={<VersionSwitch rev={rev} latest={latest} onGo={(r) => setPicked(r === latest ? null : r)} />}
    >
      <div className="reader">
        {brief && (
          <>
            <p className="meta">{rich("by {who}, {when}", { who: brief.by.name, when: <Time iso={brief.at} /> })}</p>
            <Markdown text={brief.body} />
          </>
        )}
        {err && <p className="error">{err}</p>}
        {!brief && !err && <p className="meta">{t("Loading…")}</p>}
      </div>
    </Sheet>
  );
}

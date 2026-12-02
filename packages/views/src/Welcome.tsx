// The first minute: one question (what do you do?) and the language their agents use with them, beside the
// product playing that job's day, then, while the workspace is empty, sentences to say to an agent. The
// example is drawn, never recorded.
import { useEffect, useState } from "react";
import { JOBS, JOB_IDS, TEMPLATES, closestLanguage, type AgentInfo, type JobId, type LanguageTag, type StageType } from "@trail/core";
import { api, type Me, shownError } from "./api";
import { copyText } from "./copy";
import { chosenLanguage, named, setLanguage as showScreensIn, t } from "./i18n";
import { Icon, type IconName } from "./icons";
import { JOB_COPY, inTrail, startersFor, type Scene } from "./jobs";
import { Avatar, ChoiceChips, LanguageMenu, StageIcon, TrailMark, type AvatarFor } from "./ui";
import { UpdateNote } from "./Settings";

const CLAUDE: AvatarFor = { name: "Claude", kind: "agent", client: "claude-code" };

/** Said, recorded, in progress, at the approval, approved: how long each stays before the next. */
const BEATS = [1300, 1200, 1700];
const AT_APPROVAL = BEATS.length;
const APPROVED = AT_APPROVAL + 1;

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** One piece of work, from a sentence to the person's decision, in the product itself. */
function ExampleScene({ job, agent, workspace, prefix }: { job: JobId; agent: AvatarFor; workspace: string; prefix: string }) {
  const scene: Scene = JOB_COPY[job].scene;
  const [beat, setBeat] = useState(() => (still() ? AT_APPROVAL : 0));
  useEffect(() => {
    const wait = BEATS[beat];
    if (wait === undefined) return;
    const t = setTimeout(() => setBeat((b) => b + 1), wait);
    return () => clearTimeout(t);
  }, [beat]);
  const stageOf = (type: StageType) => TEMPLATES[JOBS[job].template].stages.find((s) => s.type === type)!;
  const type: StageType = beat <= 1 ? "todo" : beat === 2 ? "active" : beat === AT_APPROVAL ? "waiting" : "done";
  const stage = stageOf(type);
  const key = `${prefix}-12`;
  const nav = (icon: IconName, label: string, on = false) => (
    <span className={`nav${on ? " on" : ""}`}>
      <Icon name={icon} />
      <span className="label">{label}</span>
      {on && beat === AT_APPROVAL && <span className="n pop">1</span>}
    </span>
  );
  return (
    <section className="scene" aria-label={t("Example")}>
      <div className="scene-app">
        <div className="scene-side">
          <b>{workspace}</b>
          {nav("inbox", t("Needs you"), true)}
          {nav("issues", t("All open"))}
          {nav("done", t("Finished"))}
          {nav("agent", t("Agents"))}
        </div>
        <div className="scene-panel">
          <div className="bar">
            <span className="bar-title">{t("General")}</span>
            <span className="grow" />
            <span className="meta">{t("Example")}</span>
          </div>
          {beat >= 1 && (
            <div className="scene-row appear">
              <StageIcon type={type} />
              <span className="scene-key">{key}</span>
              <b>{scene.record}</b>
              <Avatar p={agent} size={16} />
              <span className="meta" key={stage.key}>
                {named(stage.name)}
              </span>
            </div>
          )}
          {beat >= AT_APPROVAL && (
            <section className={`card scene-approval appear${beat === AT_APPROVAL ? " approval-card" : ""}`}>
              <div className="scene-says">
                <b>{scene.call}</b>
                <p>{scene.found}</p>
                <p>{scene.unchecked}</p>
              </div>
              {beat === AT_APPROVAL && (
                <div className="approval-card-foot">
                  <button type="button" className="btn primary" onClick={() => setBeat(APPROVED)}>
                    {t("Approve")}
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
      <div className="scene-agent appear">
        <header>
          <Avatar p={agent} size={16} />
          <b>{agent.name}</b>
        </header>
        <p className="scene-you">{scene.say}</p>
        {beat >= 1 && <p className="appear">{t("On it. Recorded as {key}.", { key })}</p>}
        {beat >= AT_APPROVAL && <p className="appear">{t("Done. It needs your call.")}</p>}
        {beat >= APPROVED && <p className="appear">{scene.after}</p>}
      </div>
    </section>
  );
}

/** What this browser or system asks pages to be in. */
const asked = () => (typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]);

/**
 * Asked once, of every person: what they do, and the language their agents use with them, already set to
 * the one this device shows by choice (the site page they came from), else this browser's. Skipping what they do keeps the language shown. A person welcomed before languages is
 * asked only that.
 */
export function WelcomePage({ me, agents, onDone }: { me: Me; agents: AgentInfo[] | null; onDone: () => void | Promise<void> }) {
  const [job, setJob] = useState<JobId | null>(null);
  const [language, setLanguage] = useState<LanguageTag>(() => me.language?.tag ?? chosenLanguage() ?? closestLanguage(asked()));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const onlyLanguage = me.welcomed !== false;
  const shown = (onlyLanguage ? me.job : job) ?? "founder";
  const agent: AvatarFor = agents?.find((a) => a.status === "active") ?? CLAUDE;
  async function done(answer: JobId | null) {
    setBusy(true);
    setErr(null);
    try {
      if (me.language?.tag !== language) await api.setLanguage(language);
      if (!onlyLanguage) await api.setJob(answer);
      await onDone();
    } catch (e) {
      setErr(shownError(e));
      setBusy(false);
    }
  }
  return (
    <div className="welcome">
      <form
        className="welcome-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (job || onlyLanguage) void done(job);
        }}
      >
        <TrailMark />
        <h1>{onlyLanguage ? t("Which language do you work in?") : t("What do you do?")}</h1>
        {!onlyLanguage && (
          <ChoiceChips
            label={t("What do you do?")}
            value={job}
            onChange={setJob}
            options={JOB_IDS.map((id) => ({ value: id, label: named(JOBS[id].name), icon: JOB_COPY[id].icon }))}
          />
        )}
        <div className="welcome-language">
          <span>{t("Your agents talk to you in")}</span>
          <LanguageMenu
            value={language}
            disabled={busy}
            onChange={(tag) => {
              setLanguage(tag);
              // The welcome itself shows in the language they pick.
              void showScreensIn(tag);
            }}
          />
        </div>
        <div className="welcome-foot">
          <UpdateNote />
          {err && <p className="error">{err}</p>}
          <button className="btn primary auth-submit" disabled={(!job && !onlyLanguage) || busy}>
            {t("Continue")}
          </button>
          {!onlyLanguage && (
            <button type="button" className="btn ghost auth-submit" disabled={busy} onClick={() => void done(null)}>
              {t("Skip")}
            </button>
          )}
        </div>
      </form>
      <ExampleScene key={shown} job={shown} agent={agent} workspace={me.workspace.name} prefix={me.workspace.prefix} />
    </div>
  );
}

const SKETCHES = ["sketch-page", "sketch-choose", "sketch-list"] as const;

/** While nothing is recorded: what to say to an agent. The first record takes its place. */
export function Starters({
  job,
  agents,
  offline,
  onWait,
  onSetUp,
}: {
  job: JobId | null;
  agents: AgentInfo[] | null;
  offline: boolean;
  onWait: () => void;
  onSetUp: () => void;
}) {
  const [copied, setCopied] = useState<{ n: number; at: number } | null>(null);
  const [late, setLate] = useState(false);
  const mine = (agents ?? []).filter((a) => a.status === "active");
  useEffect(() => {
    if (!copied) return;
    setLate(false);
    const look = setInterval(onWait, 4000);
    const t = setTimeout(() => setLate(true), 60_000);
    return () => {
      clearInterval(look);
      clearTimeout(t);
    };
  }, [copied, onWait]);
  const here = copied && mine.find((a) => a.last_seen_at && Date.parse(a.last_seen_at) > copied.at);
  const one = mine.length === 1 ? mine[0]!.name : null;
  return (
    <div className="starters">
      <h2>{t("Say one to your agent")}</h2>
      {mine.length > 0 ? (
        <div className="starters-agents">
          {mine.map((a) => (
            <span key={a.id}>
              <Avatar p={a} size={16} />
              {a.name}
            </span>
          ))}
        </div>
      ) : (
        agents && (
          <button className="text-link" onClick={onSetUp}>
            {t("No agents yet. Set one up")}
          </button>
        )
      )}
      <div className="starter-cards">
        {startersFor(job ?? "other").map((s, i) => (
          <button
            key={s.name}
            className="starter"
            onClick={(e) => {
              const said = e.currentTarget.querySelector<HTMLElement>(".starter-say");
              void copyText(inTrail(s.say), said).then((ok) => ok && setCopied({ n: i, at: Date.now() }));
            }}
          >
            <span className={`sketch ${SKETCHES[i]}`} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <b>{s.name}</b>
            <span className="starter-say">{inTrail(s.say)}</span>
            <span className="starter-copy">{copied?.n === i ? t("Copied") : t("Copy")}</span>
          </button>
        ))}
      </div>
      {copied && !offline && (
        <p className="meta appear" aria-live="polite">
          {here
            ? t("{name} is here.", { name: here.name })
            : late
              ? `${one ? t("Nothing from {name} yet.", { name: one }) : t("Nothing from your agent yet.")} `
              : one
                ? t("Waiting for {name}", { name: one })
                : t("Waiting for your agent")}
          {late && !here && (
            <button className="text-link" onClick={onSetUp}>
              {t("Check its setup")}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

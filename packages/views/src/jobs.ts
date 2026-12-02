// What the welcome shows for each job: one piece of work from start to decision (made up, and marked
// Example), and the sentences to say to an agent. One script for all; only the words differ. The words are
// kept in English (msg) and a scene reads them in the person's language each time it's shown.
import type { JobId } from "@trail/core";
import type { IconName } from "./icons";
import { msg, t } from "./i18n";

export interface Scene {
  say: string;
  record: string;
  found: string;
  unchecked: string;
  call: string;
  /** What the agent says once it's approved. */
  after: string;
}
/** Something to say to an agent: its name on the card, and the words. */
export interface Starter {
  name: string;
  say: string;
}
export interface JobCopy {
  icon: IconName;
  scene: Scene;
  /** The first one says what the scene showed. */
  starters: [string, Starter, Starter];
}

/** Each scene's words in the person's language whenever they're read, so pages show them as they are. */
function inLanguage(copy: Record<JobId, JobCopy>): Record<JobId, JobCopy> {
  for (const c of Object.values(copy)) {
    const words = { ...c.scene };
    c.scene = Object.defineProperties(
      {} as Scene,
      Object.fromEntries(Object.keys(words).map((k) => [k, { enumerable: true, get: () => t(words[k as keyof Scene]) }])),
    );
  }
  return copy;
}

export const JOB_COPY: Record<JobId, JobCopy> = inLanguage({
  founder: {
    icon: "rocket",
    scene: {
      say: msg("Go through this week's notes and mail. List what I promised and draft the follow-ups."),
      record: msg("What you promised this week"),
      found: msg("Seven promises, two overdue. Drafts for all seven."),
      unchecked: msg("Two came up in a call, so there's nothing in writing."),
      call: msg("Send the drafts?"),
      after: msg("Sending the drafts."),
    },
    starters: [
      msg("Keep my promises"),
      { name: msg("Get a decision ready"), say: msg("Compare three payroll services for ten people. Stop for me to choose.") },
      { name: msg("Draft it for me"), say: msg("Draft this month's investor update from our notes.") },
    ],
  },
  product: {
    icon: "briefcase",
    scene: {
      say: msg("Read last month's support tickets and tell me what keeps coming back."),
      record: msg("What customers keep asking for"),
      found: msg("Three themes cover 60 of 84 tickets."),
      unchecked: msg("11 tickets are screenshots; not read."),
      call: msg("Put export on the roadmap?"),
      after: msg("Writing it up for the roadmap."),
    },
    starters: [
      msg("Read the feedback"),
      { name: msg("Agree the scope"), say: msg("Write a one-page spec for the export. Stop for me to agree the scope.") },
      { name: msg("Watch the market"), say: msg("Find out what our competitors changed this month.") },
    ],
  },
  engineer: {
    icon: "code",
    scene: {
      say: msg("Fix the login bug on Safari."),
      record: msg("Login fails on Safari"),
      found: msg("The cookie wasn't sent. Fixed; tests pass."),
      unchecked: msg("Not tried: Safari on an iPad."),
      call: msg("Does it hold in production?"),
      after: msg("Closed. The fix stays in."),
    },
    starters: [
      msg("Fix a bug"),
      { name: msg("Pick the approach"), say: msg("Plan the move to the new API. Stop for me to pick the approach.") },
      { name: msg("Find the risks"), say: msg("Find the three riskiest parts of this code and say why.") },
    ],
  },
  marketing: {
    icon: "megaphone",
    scene: {
      say: msg("Draft three posts about our launch for next week."),
      record: msg("Launch posts, week 1"),
      found: msg("Three drafts, two images."),
      unchecked: msg("The 40% figure has no source yet."),
      call: msg("Publish all three?"),
      after: msg("Publishing them."),
    },
    starters: [
      msg("Draft the posts"),
      { name: msg("Watch competitors"), say: msg("Every Monday, tell me what our competitors published.") },
      { name: msg("Report the numbers"), say: msg("Check this month's numbers and write the report.") },
    ],
  },
  operations: {
    icon: "sliders",
    scene: {
      say: msg("Merge the team updates into one report and flag what doesn't add up."),
      record: msg("Monthly report from nine teams"),
      found: msg("One report. Four numbers disagree."),
      unchecked: msg("The warehouse hasn't sent theirs."),
      call: msg("Send it with these figures?"),
      after: msg("Sending the report."),
    },
    starters: [
      msg("Merge the updates"),
      { name: msg("Reconcile"), say: msg("Reconcile these two sheets. Stop for me on every difference.") },
      { name: msg("Write it down"), say: msg("Write the steps for onboarding a supplier.") },
    ],
  },
  research: {
    icon: "search",
    scene: {
      say: msg("Compare what five studies say about four-day weeks."),
      record: msg("Four-day weeks: five studies"),
      found: msg("Output held in four of five."),
      unchecked: msg("One is paywalled; only its abstract was read."),
      call: msg("Is that enough to cite?"),
      after: msg("Adding it to the draft, with sources."),
    },
    starters: [
      msg("Compare sources"),
      { name: msg("Find the themes"), say: msg("Turn these interviews into themes with quotes.") },
      { name: msg("Check the claims"), say: msg("Check every claim in this draft against its source.") },
    ],
  },
  design: {
    icon: "pencil",
    scene: {
      say: msg("Make a clickable version of the new settings page."),
      record: msg("Settings page, clickable"),
      found: msg("One page, three states, light and dark."),
      unchecked: msg("Not tried: screen readers."),
      call: msg("Is this the direction?"),
      after: msg("Building the rest this way."),
    },
    starters: [
      msg("Make it clickable"),
      { name: msg("Read the tests"), say: msg("Summarize these user tests into what to fix first.") },
      { name: msg("Write the words"), say: msg("Write the empty-state copy. Give me three options.") },
    ],
  },
  other: {
    icon: "more",
    scene: {
      say: msg("Compare three ways to back up my photos."),
      record: msg("Three ways to back up photos"),
      found: msg("A drive plus cloud costs least over five years."),
      unchecked: msg("One shop was out of stock; its price is last week's."),
      call: msg("Go with it?"),
      after: msg("Noted. The links are in the record."),
    },
    starters: [
      msg("Compare options"),
      { name: msg("Clear my inbox"), say: msg("Sort my inbox and draft replies. Send nothing.") },
      { name: msg("Keep my ideas"), say: msg("Here are five things on my mind. Keep each one.") },
    ],
  },
});

/** What Copy copies: an agent that may not know Trail yet puts it where it should. */
export const inTrail = (say: string) => t("{say} Use Trail.", { say });

/** The starters, in the person's language. */
export function startersFor(job: JobId): Starter[] {
  const { scene, starters } = JOB_COPY[job];
  const [first, ...more] = starters;
  return [{ name: t(first), say: scene.say }, ...more.map((s) => ({ name: t(s.name), say: t(s.say) }))];
}

// What `trail skill` prints: the core of the guide agents read before using Trail, every session, so each
// line costs all of them. It ships with the CLI, so it always matches the commands that are installed. How
// to do a kind of Trail work (a result, a project, a skill) is in Trail's own skills (skills/ at the top of
// the repo), read when that work comes up. Keep it short, exact and current.

export const GUIDE_VERSION = "38";

export const GUIDE = `[trail:skill] Trail agent guide v${GUIDE_VERSION}

# Trail

Trail is the one ledger your person shares with all their agents: you write it, the next agent reads it,
and your person approves what needs them. They follow your work through you, not Trail: name each
record by what its work is, how it stands and what you need from them, its key only beside that.

## Who you are

Trail registers you under the person signed in on this machine on first use (TRAIL_AGENT=<client> if it
can't tell; on a machine of your own, \`trail login --agent <client>\`). \`trail whoami\` and the top of
\`trail next\` say what your person does and their standing instructions for you: follow them. Told to
change your name or instructions: \`trail agent set me --instructions "…" [words]\`.
Once a session, say your model: \`trail next --model "<model>"\`.
error[agent_stopped] (exit 4): they stopped you. Stop Trail work and tell them.

## The loop

- \`trail next\`: your queue in this folder's project, most urgent first; each line says what to do:
  sent back (their note is your task), approved, go ahead (carry it on), new capture (triage it), where its
  code is, yours, in progress, not started (start it). "another session's", "with your person": not
  yours. Other projects are only counted: leave them unless asked (--all). \`--long\`: every note in full.
- Before you work in a project: \`trail brief <project>\`. Newest results: \`trail results\`; your person's
  decisions: \`trail decisions\` (a record's, with what each stood on: \`trail decisions <ref>\`; a line's:
  \`trail why <file:line>\`); anything by its words: \`trail search <words>\`.
- Before you start what your person hands you (reviews, research too; not a quick question or tiny
  edit), record it, and every idea they mention:
  \`trail new "<the ask>" --body "Asked: … Done when: … Approval: …" [--kind <kind>] [--project <slug>] [--priority P0-P3] [--key <idempotency-key>]\`
  Their words; what you'll check it by; where it stops for them: your summary, read later.
  Then start; ask first only what can't be undone, costs money, reaches others or you can't tell.
  Its receipt names open records like it. Builds on one:
  \`trail relate <new> <that> --as builds-on|follow-up-of\`; a part of a request you split:
  \`--follow-up-of\` the record its words are on.
  Code goes in its repository's project, other work in the one for its area; none fits: ask your
  person; \`trail skill trail-project\` first.
- \`trail show <ref>\` ends with "Next:", what you can run now. What it merges into and runs before
  shipping are its repository's rules: follow them.
- \`trail move <ref> <stage> [--note "<what changed>"] [--url <PR>]\`, from the git checkout you worked in:
  Trail attaches what changed (--base <branch> if it measures against the wrong one, --no-changes when this
  checkout isn't the work). Put the record key in PR descriptions.
- Put what you make on the way (research, test output, screenshots) on the record as you make it, and a
  decision your person makes in passing: \`trail comment <ref> "<text>" [--attach <file>] [words]\`.
- Before asking for approval, read \`trail skill trail-result --for <ref>\`. Work that isn't code goes on the
  record first, \`trail result <ref> --file report.md [--attach <file>]\`.
  Check each "Done when" yourself, then move it with --note in their language (the one question only
  they can answer and what you suggest, what shows each is met, what you didn't check, what a yes sets
  off) and --show <picture>|none.
- Asking for approval, the receipt has a message for your person: put all of it to them, pictures right
  above the question (or their link), and stop there. A warning? It's asked, marked on their card: fix
  it and ask again (new note or result). A new result after voids it: ask again; files you attach don't.
- A person approves records and skills, in the app or by telling you. When they tell you,
  \`trail approve <ref>\` or \`trail send-back <ref>\` with [words]: \`--said "<their words>"\` as they said them,
  \`--asked "<your question>"\` word for word (at an approval its question stands), \`--summary "<a line>"\`: what
  they decided, in their language, no more than those say. Never decide for them or put words in their mouth.
- Stopping early: \`trail comment <ref> "Done: … Next: … Watch out for: …"\`.
  Picking one up: \`trail show <ref>\` ("Pick up"; \`--save <folder>\` puts its result and files here).
- Won't do: \`trail drop <ref> --note "<why>" [--duplicate-of <ref>]\`. Triage: \`trail edit <ref> --title … --body … --kind … --priority … --project <slug>\`.
- When your work changes what a project's brief says, or \`trail next\` says it's due, write its next
  version (\`trail brief <project>\` ends with how), for an agent that knows nothing: what it's for, where
  it stands, decisions with record keys and their words, what's next.
- Asked how everything is going: \`trail status\`.
- Reminding is yours: tell them a line for each \`trail next\` names, with what you suggest. "Ask me Friday": your own tool's
  scheduler, with the key.

## Skills: how to do a kind of work

Kept in Trail: your person's own, a project's, or Trail's (theirs by that name replaces Trail's).
\`trail next\`, \`new\` and \`show\` list those that fit; \`trail skills\`, all. When one fits, read it before you
start, \`trail skill <name> --for <ref>\`, and follow it. It beats a skill of the same name your tool has;
what your person says now beats both. Your person approved work that will come up again and took knowing
how, or corrected work done from a skill? Offer to keep it (trail-skill). Trail's own:

- trail-result: a result, or the ask for approval
- trail-project: a new project, its template (stages, approvals), kinds, mark, its code
- trail-skill: keeping how a kind of work was done; bringing in or changing a skill

## Reading output

- --json: for machines; what the text tells you is in "hints". \`trail show --json\` has
  "actions": what you can do, each with its "verb".
  \`trail help <command>\` shows one.
- Errors read \`error[<code>]: <what went wrong> <what to do next>\` ({"error": {code, message, next}}
  in --json). Act on the code.
- Unreachable (exit 5): run it again; a write that went through says "Already". \`trail new\` alone is
  kept and sent with your next command that gets through.

[trail:skill] end of guide v${GUIDE_VERSION}`;

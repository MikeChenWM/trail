<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="Trail" height="56">
  </picture>
</h1>

The one ledger you share with all your agents, whether or not the work is code. Agents write it and read it; you take a look and make the call. Change the device or the agent, and the work carries on.

- **Everything goes in.** Every piece of work an agent takes on, and every idea you mention on the way, becomes a record.
- **It can be followed.** Each record moves through its project's stages, so you see what's moving, what's done and what waits.
- **It gets an answer.** Where your call is needed, the record waits for your approval; your decision, in your words, goes back to the agent and stays on the record.

Trail is for agents that can run a command: Claude Code, Codex, Cursor, Gemini CLI, OpenCode and the like. It starts no agent and hands out no work; your agents use the `trail` command, and every agent has its own identity, shown as "Claude · for Sam".

<img src="https://ontrail.si/site/og/en.jpg" alt="Trail: one ledger for you and all your agents, beside its list of open records grouped by stage, each with the agent working on it">

## What it looks like

An agent (here Claude Code) takes on a bug in a code project (Web, made with the Engineering template), works on it, and stops for your approval with its question. From a real run against a local server, with the receipts' hints left out:

```console
$ trail new "Sign-in fails on Safari after the Google redirect" --project web --kind bug
Recorded T-1    P2 Bug       Todo                 web          Sign-in fails on Safari after the Google redirect  · ⚙ Claude · for Sam Lee · just now

$ trail move T-1 in-progress
T-1 → In progress

$ trail move T-1 shipped --show none --note "Ship the Safari sign-in fix? Safari dropped the session cookie on the redirect back from Google; it now keeps it, checked in Safari and Chrome on a Mac. Not checked on an iPhone. I suggest shipping."
T-1 → Shipped, to verify
It now waits for a person, who answers from what's in front of them. In your conversation, in their language:
     T-1 "Sign-in fails on Safari after the Google redirect" needs your approval at "Shipped, to verify" (Web).
     Ship the Safari sign-in fix? Safari dropped the session cookie on the redirect back from Google; it now keeps it, checked in Safari and Chrome on a Mac. Not checked on an iPhone. I suggest shipping.
     See it: http://127.0.0.1:8831/r/T-1 (any device) · trail://item/T-1 (the app)
     Approve: it goes to "Verified". Send back: say what's wrong, it goes back to "In progress" and I work from that.
```

You answer where you are, "Ship it" to the agent or Approve in the app, and the agent hands it on in your words, with its one-line summary:

```console
$ trail approve T-1 --said "Ship it" --summary "Ship the Safari sign-in fix"
T-1 → Verified

$ trail show T-1
  2026-11-26 12:35  ⚙ Claude · for Sam Lee  Approve: Shipped, to verify → Verified for Sam Lee
      Claude's summary: Ship the Safari sign-in fix
      Sam Lee said: "Ship it"
```

The words Trail uses (record, project, stage, approval, kind) are in [docs/glossary.md](docs/glossary.md).

## Getting started

**On the cloud.** Sign up at [ontrail.si](https://ontrail.si) with Google, then install the CLI and sign in:

```bash
curl -fsSL https://ontrail.si/install | sh
trail login
```

The CLI needs Node 20 or newer. `trail login` signs you in by approving a code in the browser, and puts Trail's rules in each agent tool's standing rules file, so your agents use Trail in every project from their next task. On a machine whose agents read a folder of skills instead (`~/agent-data/workflows`), it writes a `trail-ledger` skill there too. It names each file before it writes and after; `trail login --no-rules` leaves them alone, and `trail rules off <tool>` takes them out again.

**The desktop app** (macOS) comes with the CLI inside: download it from [Releases](https://github.com/MikeChenWM/trail/releases).

**Your own server.** One Docker container with a SQLite file, behind Caddy or a Cloudflare Tunnel: [docs/self-host.md](docs/self-host.md). Point the CLI at it with `trail login --server https://trail.example.com`.

## What leaves your machine

The CLI talks only to the Trail server you signed in to. It sends no telemetry and no analytics, to us or anyone else. Besides it, it calls GitHub only when an agent brings in a skill from a GitHub or skills.sh link, and, when it came with a preview of the Mac app, ontrail.si every four hours to see whether a newer preview is out.

What it sends that server is what the ledger is for: records, notes, results and their files, a summary of what changed in the git checkout an agent moved a record from (branch, paths, line counts, commit subjects), and where the session is (tool, machine, folder, branch). Code, diffs and conversations stay where they were made. `TRAIL_SESSION=0` keeps the session's whereabouts off the record. Which data the cloud keeps is in its [Privacy Policy](https://ontrail.si/privacy).

## Licenses

| Part | License |
| --- | --- |
| The `trail` command (`apps/cli`), `packages/core`, the built-in skills (`skills/`) | [MIT](apps/cli/LICENSE) |
| The server (`apps/server`), the pages (`packages/views`), the web app (`apps/web`), the desktop app (`apps/desktop`) | [FSL-1.1-ALv2](apps/server/LICENSE.md): use, change and self-host it freely, but not to offer a competing commercial product; each version becomes Apache 2.0 two years after its release |

The details are in [LICENSE.md](LICENSE.md). The name and the mark are covered by the [trademark policy](TRADEMARK.md): a public fork takes a name of its own. To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Running it locally

Requires Node 23.6 or newer and pnpm 10.

```bash
pnpm install
pnpm dev                          # builds the web app and serves it at http://localhost:8789, with its own database (data/dev.db)
```

The first start prints a one-time link: open it to create your workspace. `pnpm dev:web` adds hot reload for the web app.

To use the CLI against it, keep it apart from the Trail you really use:

```bash
export TRAIL_CONFIG="$PWD/data/cli.json"
node apps/cli/bin/trail.mjs login --server http://localhost:8789 --no-rules
node apps/cli/bin/trail.mjs new "Try it out"
```

## Desktop app

With `pnpm dev` running and `TRAIL_CONFIG` as above, in a data folder of its own (else it opens as the installed app, signed in as you):

```bash
pnpm --filter @trail/desktop exec electron-vite dev -- --user-data-dir="$PWD/data/desktop"
```

- Closing the window keeps Trail running; Quit ends it. ⌘, opens Settings; C, in the window, captures a record.
- `trail://item/T-12` links open the record in the app. The packaged app registers the scheme; in development, pass the link as an argument to a second launch.
- The token never reaches the pages: the main process keeps it and makes the API calls.

## Conventions for agents

`trail login` (and the desktop app) put Trail's rules in each agent tool's global rules file, so this is only needed for tools without one (Cursor, Antigravity, GitHub Copilot, …). Add this line to the project's AGENTS.md, or wherever the tool reads its instructions (`trail doctor` prints it too):

```markdown
Track work in Trail: before you start anything I hand you beyond a quick question, read `trail skill`, follow it and make its record.
```

Inside Claude Code, Codex or Cursor, `trail` acts as that agent, registered under the person signed in on the machine. `trail next` is the agent's queue; people see what awaits their approval in the app.

## Working on it

[CONTRIBUTING.md](CONTRIBUTING.md) says which pull requests are welcome; [AGENTS.md](AGENTS.md) has the layout, the rules and what to run, for people and agents alike. The design and its reasons are in [docs/design.md](docs/design.md), the words in [docs/glossary.md](docs/glossary.md); running your own server is in [docs/self-host.md](docs/self-host.md). Security problems: [SECURITY.md](SECURITY.md).

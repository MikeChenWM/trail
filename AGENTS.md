# Trail agent instructions

Trail is a ledger for people and agents working together: agents do the work, people watch and approve where agreed. [docs/design.md](docs/design.md) is the source of truth for product goals, phases and trade-offs. Read the part your change touches, and update it when you decide something that conflicts with it:

| Changing | Read there |
| --- | --- |
| Approvals, who decides, what people can do | [Where human-in-the-loop starts and stops](docs/design.md#where-human-in-the-loop-starts-and-stops), [What people do](docs/design.md#what-people-do) |
| Records, stages, kinds, projects | [Concept model](docs/design.md#concept-model) |
| The CLI, the guide, API errors | [The agent interface](docs/design.md#the-agent-interface-the-core-product) |
| Skills | [Skills](docs/design.md#skills) |
| What's stored, offline, picking up | [What lives in the cloud](docs/design.md#what-lives-in-the-cloud-and-what-stays-on-the-machine) |
| Pages, the desktop app, signing in, words | [The interface people look at](docs/design.md#the-interface-people-look-at) |
| Adding something new | [Not yet](docs/design.md#not-yet): it may be out on purpose |

Rules marked *tested* fail `pnpm test` when broken. Then fix what broke them; never loosen the check.

If AGENTS.local.md exists here or in a folder above (worktrees nest in the main checkout), read it too: that machine's rules, which win. Claude Code reads it as CLAUDE.local.md.

## Layout

*Tested* (`checks/boundaries.test.ts`): what each package may import.

| Where | What it is | It may not use |
| --- | --- | --- |
| `packages/core` | Vocabulary, templates, API input validation, and the move rules (`planMove` / `availableMoves`): whether a state change is allowed is decided only here; the server enforces it, and the CLI and UI never decide | Node, the page, the environment; only zod |
| `packages/views` | Pages shared by web and desktop | Node, Electron, `fetch`: the API goes through the host's transport |
| `apps/web`, `apps/desktop` | A browser shell and an Electron shell around views | In desktop pages: Node, Electron, `fetch` (the person's token stays in the main process) |
| `apps/cli` | The `trail` command. Node strips its types, so only erasable TS (no enums, parameter properties, namespaces) | Anything but Node and core |
| `apps/server` | Hono, on Node with SQLite and on Workers with D1 | Node, outside `main.ts`, `admin.ts`, `db.ts`, `migrate.ts` |
| `apps/site` | The cloud's website, never in the public repo | The app |

## Rules

- The product is called Trail, capital T. What people type or machines match stays lowercase: the `trail` command, ontrail.si, `trail://`, paths, package names.
- English is the repo language: code, comments, docs, commits and the source of UI copy (through `t()` in `i18n.tsx`); translations only in `locales/<tag>.json` (`checks/locales.test.ts`). *Tested.*
- The repo is public: no paths of a machine, personal emails, company names, ids or keys in any file; examples are made up (`checks/public.test.ts`). *Tested.*
- Every table carries `workspace_id`, except the sign-in ones (*tested*), and every query filters by the caller's workspace or takes an id from a query that did. New endpoints go in `apps/server/src/routes.test.ts` (*tested*), with a cross-workspace case.
- Each fact lives in one place: the stage only in `items.stage_id`, history only in `events` (`item_cache` caches it, *tested*). GETs only read.
- Writes use `version` for optimistic concurrency: each change increments it; a write that read an older one is refused. Several statements go in one `db.batch`, later ones depending on the first with `WHERE changes() = 1`.
- `apps/server/migrations/` is the only source of the schema. Only add files, numbered on; never edit one on main: databases that have it won't run it again. No triggers: the database only backs things up with primary keys, unique constraints, foreign keys and CHECK. *Tested.*
- Tokens are stored only as SHA-256 hashes; the CLI keeps them in `~/.config/trail/config.json` (mode 600). Never print one (terminal, logs, commits).
- Design for agents first: work out how an agent reads and calls a feature before how the UI shows it. A command is in `trail help`, and what the guide and the documents tell people to run exists. *Tested.*
- The UI is gray and black, and subtracts: ask whether something helps people *see*, or makes them *do it themselves*; the latter is out by default.

## UI rules

These hold for every page and the desktop app (*tested* in `packages/views/src/rules.test.ts`).

- One component set, no one-offs: pages use only the shared components and tokens (`ui.tsx`, `icons.tsx`, `styles.css`). Anything missing goes into the shared set first. No inline styles, no colors, no class without a style in pages; a page may only pass data through a CSS variable (`style={{ "--grow": n }}`). *Tested.*
- Restrained copy: a status appears only while it's true, small and in place; no banners and no explanatory subtitles. Before adding a sentence, ask what someone would get wrong without it. *Tested* limits, in every language (CJK counts two): settings row title 32 characters and description 80, settings section title 20, empty state 40 plus a hint of 80, notice 80.
- No em dashes in anything people or agents read (UI, CLI output, API errors, documents). *Tested.*
- Tooltips only through `data-tip` (and `data-keys` for a shortcut), shown by the shared `Tooltips` layer; never the native `title` attribute. Icon-only buttons have both `aria-label` and `data-tip`. *Tested.*
- Motion: 100 to 200 ms, `--ease`, on state changes (and the landing's logos), none under `prefers-reduced-motion`. *Tested.*
- Settings: every setting is a `SettingsRow` inside a `SettingsSection` (a title, at most a short line, at most one control). A group's one action sits beside the section title (`action`), not on an empty row.
- Choosing: a few options side by side use `Segmented`, as icons with a tooltip when the options have a familiar icon; on or off uses `Switch`.
- Settings and other page-sized panels open over the page you were on; Esc puts you back.

## Ways to hurt yourself

- The `trail` on your PATH and the installed desktop app are signed in to the Trail you really use (ontrail.si or your own): never try a change with them. From the checkout, run the CLI with `TRAIL_CONFIG` set to a throwaway file ([README.md](README.md#running-it-locally)), and `HOME` for `login` and `rules` (they write rules files); `pnpm bootstrap` replaces the `default` sign-in in the config it finds.
- Start the desktop app with its own `TRAIL_CONFIG`, `--user-data-dir` and `HOME`, or it runs as you.
- `pnpm --filter @trail/desktop dist:install` replaces /Applications/Trail.app; to look at a build, open a copy from apps/desktop/release.
- Agents share a checkout: stop only servers you started.
- Run `npx asar extract-file` in a temporary folder: it overwrites that file where you are.

## Checking your work

In a new worktree, run `pnpm install` first. Say what you ran and what you didn't.

| Changed | Run |
| --- | --- |
| Anything | `pnpm format`, `lint`, `typecheck`, `test` |
| The API, the CLI or the database | `bash apps/server/scripts/smoke.sh` (its own server and database), also with `SMOKE_RUNTIME=worker` |
| A page | `pnpm dev` (port 8789, its own `data/dev.db`): click through it in a real browser. Screenshot it at about 900×700 and phone width, light and dark, and look at the edges: nothing cut off or scrolling sideways. A script that finds elements is no visual check |
| The desktop app | `pnpm --filter @trail/desktop dist`, then open a copy of the build as above |

CI runs the first two rows. Releasing: `docs/releasing.md`.

## Writing it down

- Commits are conventional, signed off (`git commit -s`, [CONTRIBUTING.md](CONTRIBUTING.md)), and say what is true now: `feat: an ask carries what it takes to judge it`.
- A rule a machine can hold becomes a test, in `checks/` or `rules.test.ts`, and takes a line here at most.
- Decisions and their reasons go in `docs/design.md`; what code, a type or a test says doesn't. When something changes, rewrite the text it makes wrong instead of adding a second account.
- Research and plans go in the issue or pull request, not the repo.

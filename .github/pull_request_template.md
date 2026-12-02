<!-- Read CONTRIBUTING.md first. A change that isn't a fix starts as an issue we agreed on: link it. -->

## Problem

<!-- What's wrong or missing, for whom, and how you know. Link the issue. -->

## Change

<!-- What is true after this pull request that wasn't before. -->

## Scope

<!-- What this touches (packages, the API, the database, pages) and what it leaves alone on purpose. -->

## Verification

<!--
What you ran and what you saw: commands and their result, screenshots of a page before and after
(light and dark, at desktop and phone width), the CLI's output. "Tests pass" is not evidence on its own:
say what you checked by hand, and what you didn't check.
-->

- [ ] `pnpm format`, `pnpm lint`, `pnpm typecheck` and `pnpm test`
- [ ] `bash apps/server/scripts/smoke.sh`, also with `SMOKE_RUNTIME=worker` (the API, the CLI or the database changed)
- [ ] Clicked through in a browser (a page changed)
- [ ] `docs/design.md` updated (a decision changed)
- [ ] Every commit signed off (`git commit -s`)

## How it was made

<!--
Written by hand, or with an agent? If an agent wrote some of it, name the model and the harness
(for example "Claude Opus in Claude Code", "GPT in Codex CLI"), and say which parts you read yourself.
-->

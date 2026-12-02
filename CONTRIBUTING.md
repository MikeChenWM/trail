# Contributing to Trail

Thanks for wanting to help. Trail is young and has a strong point of view ([docs/design.md](docs/design.md)), so what gets merged depends on what it is.

## What pull requests are welcome

- **Welcome:** bug fixes with the steps that show the bug, fixes to the documents, tests for what isn't held yet, translations (`locales/<tag>.json` in `packages/views/src` and `apps/cli/src`, held to the English by `checks/locales.test.ts`), and fixes for self-hosting.
- **Open an issue first:** a new command, flag or page, a change to how records, stages or approvals work, a new dependency, or anything that goes against design.md. We agree on the shape there before you build it; a pull request for one without an issue may be closed.
- **Likely declined:** what design.md's [Not yet](docs/design.md#not-yet) leaves out on purpose, UI that makes people do the agents' work, reformatting or refactors no issue asked for, and large changes nobody has run.

Bug reports and ideas go in [issues](https://github.com/MikeChenWM/trail/issues/new/choose); security problems don't (see [SECURITY.md](SECURITY.md)).

## Working on it

- [README.md](README.md#running-it-locally) gets a server, the CLI and the desktop app running from this checkout. [docs/glossary.md](docs/glossary.md) says what the words mean.
- [AGENTS.md](AGENTS.md) has the layout, the rules and what to run. Your agent reads it too.
- [docs/design.md](docs/design.md) holds what was decided and why. A change that goes against it changes it in the same pull request.

Before you open a pull request, run what applies:

```bash
pnpm format
pnpm lint
pnpm typecheck
pnpm test
bash apps/server/scripts/smoke.sh
```

CI runs the same on every pull request, with smoke on both runtimes. `pnpm test` holds rules the project depends on (which package may import what, the UI rules, the docs naming what exists). When one fails, fix what broke it, not the check.

The pull request's template asks what it changes and why, what kind of change it is and how you know it works. Tests passing is not evidence on its own: say what you ran and saw. If an agent wrote some of it, say which model and tool, and which parts you read yourself.

Commits are [conventional](https://www.conventionalcommits.org), signed off, and say what is true now: `fix: a sign-in link that expired leads to signing in`.

## Contribution terms

Trail is under more than one license ([LICENSE.md](LICENSE.md)), and its future depends on being able to offer parts of it under a commercial license (none exist yet) and to release the FSL parts under Apache 2.0 when their time comes. So by sending a contribution (code, documentation or anything else) you agree that:

1. **It's yours to give.** You wrote it, or you have the right to submit it under these terms, and you certify the [Developer Certificate of Origin 1.1](https://developercertificate.org) for it. Sign off each commit to say so: `git commit -s`. The DCO check on every pull request fails a commit without it; `git rebase --signoff main` adds it to the ones you made, and `bash scripts/check-signoff.sh main HEAD` checks before you push.
2. **It's licensed under the license of the folder it goes into**, for everyone.
3. **You also grant Weimeng Chen, the maintainer, a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license** to use, copy, modify, publicly display and perform, sublicense and distribute your contribution and works based on it, under any terms, including commercial licenses and licenses other than the one in that folder. This includes a license under any patent claims of yours that the contribution necessarily infringes.
4. **You keep your copyright**, and you may use your contribution in any other way you like.
5. **Nothing is owed in return**: no payment, no obligation to accept or use the contribution, and no warranty from you beyond the first point.

If your employer has rights to what you write, make sure they agree before you contribute.

# Security

## Reporting a problem

Please don't report a security problem in a public issue, discussion or pull request. Use GitHub's private vulnerability reporting instead: on [github.com/MikeChenWM/trail](https://github.com/MikeChenWM/trail), Security, then Report a vulnerability ([straight to the form](https://github.com/MikeChenWM/trail/security/advisories/new)). Only the maintainers see it.

Say what it lets someone do, the version or commit, and the steps that show it. The reply, the fix and when it's disclosed are worked out in that report. Once it's fixed and released, it's published as an advisory, with credit to you unless you'd rather not.

## What's covered

- The `trail` command, the server (self-hosted or on Workers), the pages and the desktop app, at the latest release and on `main`.
- The cloud at ontrail.si.

Older releases get no fixes: update to the latest.

## Trying things

Try an attack on your own server (`pnpm dev`, or [self-hosting](docs/self-host.md)), never on someone else's data. On ontrail.si, use only an account and workspace of your own, and no automated scanning or load.

## What Trail keeps

The server stores tokens only as SHA-256 hashes. The CLI keeps its own in `~/.config/trail/config.json`, readable only by you, and the desktop app keeps its token in its main process, out of the pages. Workspaces are kept apart on every query. What the CLI sends, and to where, is in the [README](README.md#what-leaves-your-machine).

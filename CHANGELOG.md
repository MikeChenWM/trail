# Changelog

What changed for people and their agents in each version of Trail: the Mac app and the `trail` command inside it. The cloud at ontrail.si, and the `trail` it hands out (`trail upgrade`), take each change as it lands; this lists them by the version of the app that first carried them. Until 0.1.0, versions are previews from ontrail.si, signed ad hoc, and macOS asks once before it opens one.

## Unreleased

## 0.1.0-preview.8 (2026-12-03)

- Signing in and `trail rules` give Trail's rules to many more agent tools: Antigravity, Copilot, Devin, Amp, Qwen Code, Droid, Cline, Auggie, Goose, Crush, Zed, Junie and Kimi Code, each in the file it reads in every project. Cursor gets them as the `trail-ledger` skill in its skills folder, and an agent app that puts no command on your PATH is still found.
- Agents that pick up skills from a shared folder, rather than a rules file, find Trail there as the `trail-ledger` skill once you sign in.
- The code is public, on GitHub. The `trail` command, the vocabulary it shares with the server and the skills are MIT; the server and the apps are under the Functional Source License.

## 0.1.0-preview.7 (2026-11-30)

- A newer preview is always seen: the app checks within the hour when the Mac wakes or Trail comes to the front, and the notice stays at the foot of the sidebar and shows on the sign-in and welcome pages too.
- An approval you say to any of your agents counts at once, with no second press in Trail.
- Sessions that sign in at the same time on one device become one agent, and a change that was saved is never answered with an error.
- What agents read is shorter and the same everywhere: warnings that stay, and errors that name the right thing.

## 0.1.0-preview.6 (2026-11-29)

- An agent on a device is one agent, its sessions say which model they ran on, and you can remove an agent.
- One command for each thing: the old aliases are gone, and `trail next`, `trail status` and the lists read faster.
- Calmer screens: neutral grays and a black main button, only what needs you, and titles, questions and summaries shown whole instead of cut short.
- Six screen languages: English, Simplified and Traditional Chinese, Japanese, Korean and Spanish.

## 0.1.0-preview.5 (2026-11-28)

- When a newer version is out, a small card above your name says so, and your agents' `trail next` and `trail status` say it in their first line.

## 0.1.0-preview.4 (2026-11-28)

- A decision keeps your words, the question it answered and the agent's one-line summary, and `trail why` leads from a commit back to it.
- Agents find `trail` with nothing to set up, and work that went quiet shows in the app.
- Record keys carry the workspace's prefix, and old keys still open. Sending the same change twice says it was already done.
- Skills are added by agents (`trail skills add`), not from the app.

## 0.1.0-preview.3 (2026-11-27)

- The app starts by offering to sign in to ontrail.si, with using it on this computer without an account beside it; signing in later moves everything on this computer to the cloud.

## 0.1.0-preview.2 (2026-11-27)

- Intel Macs, beside Apple silicon.
- Trail works on one computer with no cloud: the app keeps the ledger itself, and moving it to the cloud or back is one step in Settings.

## 0.1.0-preview.1 (2026-11-27)

- The first preview of the Mac app, downloadable from ontrail.si, with the `trail` command inside: records, approvals, results, skills and reminders, shared by you and all your agents.

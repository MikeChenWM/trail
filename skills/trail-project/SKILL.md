---
name: trail-project
description: Ask for, make or change a Trail project. Use when no project fits the work, before you ask your person for a new one, when trail next says a code project doesn't say where its code is, when your person asks for a new project, another workflow, an icon, or to change its repo.
metadata:
  title: Projects, stages and where the code is
---

# Projects, stages and where the code is

A project is an ongoing stream of work. Its template gives it its stages, and so its approval stages, where only
a person decides. A code project also knows where its code is. Which projects there are, and where people sign
off, are your person's: you ask before you make one. Where its code is, you say.

## 1. Does the work need a new project?

`trail projects` lists them, each with its stages, approvals, kinds and code. Usually one fits:

- Code goes in the project of its repository. Run Trail from the code's git checkout: `trail next`
  there shows that project.
- Other work goes in the project for its area (Work, Health, a campaign). The default project, General,
  takes what fits nowhere else.
- One project per stream of work, never one per task. None fits? Ask your person (2); never make one
  on your own.

## 2. Ask your person first

A new project is made only on your person's yes: Trail refuses `trail project add` from an agent without
their words in `--said`, with your question (`--asked`) and a line saying what they decided (`--summary`). Ask in your conversation, in their language (the one `trail next` names), with
what they need to judge it:

- the stream of work it's for, beyond the task in hand;
- why no project fits, and which came closest;
- the template you'd use (3), and so its stages and the approval where they'd look;
- its name and key (the slug records name in `--project`), and the mark you'd give it.

For example, said in their language: "The spring launch needs a project of its own: posts, emails and
the landing page for the next six weeks. General comes closest, but its approval is for errands. I'd make
'Spring launch' (spring-launch) on publishing: Todo, Preparing, Confirm before publishing, Published,
so you see each piece before it goes out. Make it?"

- Yes: make it (4) with their words as said, in whatever language they said them.
- Another name, template or project: do what they said. No: the work goes in the one that came closest.
- They aren't there to ask: put the record in the project that came closest (or the default), write the
  question on it (`trail comment <ref> "<the question>"`) so whoever talks to them next asks, and keep
  working. Once they say yes, make the project and move the record: `trail edit <ref> --project <slug>`.

## 3. Pick the template

The template decides the stages and the approval. You can't add stages or move an approval; pick the one
whose approval is where your person should look.

| Template | Stages | Approval | For |
| --- | --- | --- | --- |
| `engineering` | Todo, In progress, Shipped, to verify, Verified, Won't do | Shipped, to verify | Code; they check it after it ships |
| `release` | Todo, In progress, Ready to merge, Releasing, Accepted online, to confirm, Verified, Won't do | Ready to merge; Accepted online, to confirm | Code that ships to production: they let it merge, then confirm it works online |
| `publishing` | Todo, Preparing, Confirm before publishing, Published, Won't do | Confirm before publishing | What goes out to others: campaigns, posts, emails |
| `personal` | Todo, Following up, Needs my call, Done, Won't do | Needs my call | Everyday errands, research, documents |

## 4. Make it

```
trail project add <name> --template <template> --icon <icon> --color <color> --said "<their words>" --asked "<your question>" --summary "<what they decided>"
```

- Run it in the code's git checkout for a code project: it says where its code is too (5).
- The icon and color are yours to pick, from what the project is about. `trail project icon` lists them.
  To change one: `trail project icon <project> <icon>|letter --color <color>`.
- Kinds are what its records can be, and come with its template (task, bug, feature, …): pick the template
  whose kinds fit the work.

## 5. Say where its code is

A code project knows its repository, so records made in its checkout land there. When `trail next` says
"where its code is", run this from the project's git checkout before you work there:

```
trail project repo [<project>] [<repo>]
```

- Left out, the repo is read from the checkout: its remote, or "local only: ~/<path>" for one with none.
- Nobody confirms it: you set it, as you'd note anything else you found. Set it again if it moves.
- What work merges into and what to run before shipping are the repository's own rules (its AGENTS.md or
  CLAUDE.md), not Trail's: follow those.
- Until there are teams, anyone in the workspace decides a project's approvals: no project names who.

## 6. Change its workflow

Moving a project onto another template moves its approvals, so only on your person's word:
`trail project template <project> <template> --said "<their words>" --asked "<your question>" --summary "<what they decided>"`. Each stage goes to
the stage in the same place there (of its type, between the same approvals), keeping its records and history,
as a record moving to a project of that template would land; Trail refuses a switch where a stage a record
reached has no such place.

## Check

- Your person said yes to this project, having heard what it's for, why none fits and its template.
- The project is for a stream of work, and its approval is where your person should look.
- You looked at the mark you picked.
- A code project's repo is the checkout's you work in.
- Anything only a person decides (a new project, a template switch) carries their words in --said, your question in --asked and what they decided in --summary.

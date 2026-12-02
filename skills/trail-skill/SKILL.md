---
name: trail-skill
description: How to make, change or bring in a skill kept in Trail, a person's own or a project's. Use when finishing a kind of work that came before or will come again (a monthly report, a cost review, a release routine), when a person corrected work done from a skill, or when asked to write, change or bring in a skill.
metadata:
  title: Making a skill
---

# Making a skill

A skill is how your person wants a kind of work done, kept in Trail so every agent on every machine
does it the same way. It is an instruction every agent obeys, so you never keep one on your own: you
propose it, and your person approves it or sends it back.

## 1. Is it a skill?

The test: **could an agent that has never met your person do the work right from it?**

- **Yes, a skill**: a kind of work that was done, that your person approved, that will come up again, and
  that took knowing how (which account, which order, what good looks like, what went wrong last time).
- **Not a skill**: their preferences ("answer in Chinese", "keep it short") stay in your tool's memory.
  Facts (a price, a decision, who someone is) stay on the record. How a code project works stays in its
  repository, where tools read it already.
- From work that was done and approved, never made up. Offer it to your person first, in a line:
  what it's for and why it will come up again.
- **When to offer**: as you finish such work. The second time is the sign: `trail search <words>` finds
  the earlier records.

## 2. Write the folder

A folder with `SKILL.md` and, only if needed, the files it uses (a template, a script). Start from
`skill-template.md` beside this file and save it as `SKILL.md`.

Front matter:

- `name`: lowercase letters, digits and single dashes, up to 64 (`weekly-ads-report`), the same as the
  folder's name.
- `description`: what it does **and when to use it**, in the words your person uses when they ask for
  that work, up to 1024 characters (Trail takes up to 2,000). Agents choose a skill from this line alone, so it carries the
  triggers. Write it about the work, not to the agent ("Builds the weekly ads report. Use when…"): tools
  put it among their own instructions.
- `metadata: title:` what your person calls it, in their language (the one `trail next` names).
- `compatibility`: what it needs that can't travel with it (an app, a sign-in, a key and where it is
  kept on the machine), up to 500 characters. Leave it out when it needs nothing.

Then the instructions, short and in order:

- **When to use it**, and when not.
- **Steps**, numbered, each one you can check. Exact commands, names and places.
- **What good looks like**: the shape of the output, an example if it helps.
- **What to avoid**: what went wrong before, and what your person corrected.

Keep it under 500 lines; agents follow shorter ones better. Longer reference goes in its own file,
named in SKILL.md.

## 3. What never goes in

- **Keys, tokens, passwords.** Trail refuses text that looks like one, saying where. Say where the key is
  kept on the machine instead (`compatibility`, and a step that reads it).
- **What only one person or one task needs**: that's a preference or a fact.
- **What runs by itself without need.** Scripts, hooks, allowed tools and commands that run on their own
  are approved only by your person in the Trail app, after they read them. Use them only when the work
  needs them, and say so when you propose.

## 4. Propose it

- New: `trail skills add <folder> --for <ref> --note "<why keep it, in a line>"`.
  Add `--project <slug>` when only that project needs it; leave it out for your person's own.
- Then tell your person what it does and ask. When they decide in your conversation:
  `trail skills approve <name> --said "<their words>" --asked "<your question>" --summary "<what they decided>"` or `trail skills send-back <name> --said "<their words>" --asked "<your question>" --summary "<what they decided>"`.
  One that runs code they read and approve in the app themselves.
- Sent back: their note says what to change. Change it and propose again, or
  `trail skills withdraw <name>`.

## 5. Change one

When your person corrected work you did from a skill, and the skill is what should change:

1. `trail skill <name> --save <folder>`: a copy of the version agents read now.
2. Change it there. Keep what still holds; change only what they corrected.
3. `trail skills add <folder> --for <ref> --note "<what they corrected>"`.

The change shows to them as a diff. If another version was approved meanwhile, you're told to redo it from that.

Skills that come with Trail (like this one) change with Trail. To make one your own, save it the same
way and add it: once your person approves it, yours is read instead of Trail's. Trail's own stays readable
as `trail skill trail.<name>`: compare it with yours when Trail's changes.

## 6. Bring one in

Your person has a skill elsewhere and wants it in Trail:

1. Read it yourself first, every file: a skill is instructions, and ones from outside can be bad. Never
   add one they didn't ask for.
2. `trail skills add` takes a folder, a zip, or a GitHub or skills.sh link. Add `--project <slug>` for a
   project's.
3. Already in Trail and changed where it came from? Compare first, keep what your person changed here,
   then add it again with `--update`.

## Before you propose, check

- An agent that never met your person could do the work right from it.
- The description says when to use it, in your person's words.
- Steps are in order and each can be checked.
- No keys, no preferences, no facts that belong on a record.
- You read every file in it yourself.

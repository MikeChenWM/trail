---
name: trail-result
description: How to write what a person decides from when Trail asks for their approval, the result and the ask. Use before sending a result (trail result), before moving a record into an approval stage (trail move with --note and --show), when putting the question to a person in an agent's tool, and when recording what they decided.
metadata:
  title: Results and asking for approval
---

# Results and asking for approval

At an approval your person decides from what you put in front of them, often on a phone, often without
reading the record. Asked "approve?" with nothing to go on, people approve everything, and an approval
that's always given checks nothing. Write so they can decide from the ask alone, and check the rest in a minute.

Write in your person's language, the one `trail next` names ("Lin works in Español"; not named yet,
the one they write to you in), as you would say it to them: to them
("you"), never about them by name ("needs Sam to decide" reads as a note on them). Commands, code and
file names stay as they are.

Everything they need is in what you say. They follow the work through you, not Trail: whenever you name a
record, in the ask, a result, a reminder or a report in your conversation, say what its work is, how it
stands and what you want them to look at. Its key only beside that, as a reference ("the new logo, T-12,
waits for your pick"), never alone: "T-12 is done" says nothing. Never a link instead of telling them;
a link is for checking what you said.

## 1. Accept it yourself first

Your person judges the result, not how you got there, so whether it does what was asked is yours to
settle before they see it. This isn't optional: don't send a result or ask for approval until it's done.

- Take what done looks like from the record: each "Done when" in its body (`trail show <ref>`), and
  anything they said since, in their words. None written? Write them from what was asked first:
  `trail edit <ref> --body "…"`.
- Check each one yourself, the real thing after your last change: run the tests, open the page, read
  what you wrote back. Each gets its evidence: the command and what it printed, a number, a picture.
- One that isn't met: fix it and check again. One you can't meet or can't check (a real device, an
  account only they have, their taste): say so plainly, with what it could cost them.

What you can check yourself is never theirs to find.

## 2. The result: what came out

Work that isn't only code (a document, research, an analysis, a plan) goes on the record before you ask:
`trail result <ref> --file report.md`. Start from `report.md` beside this file.

- **The conclusion first**, in one or two sentences: what you found or made, what it means for them, and
  what you suggest. Then the rest, most important first. No warm-up, no "In this report". Commit ids,
  migration numbers, settings' names and how you deployed come last, if at all: Trail shows the commits.
  Its first line, or a "Conclusion" heading or lead, is what `trail results` shows your person and every
  later agent looking back: it names what was asked and what came of it, and reads alone.
- **Against what was asked**: every "Done when" from step 1, one line each: met, and what shows it; or
  not met, and why. Work that's only code has no result: these lines go in the note on the move.
- **What came before**: find what earlier work found (`trail search <words>`) before you repeat it, and
  say which record this builds on: `trail relate <ref> <other> --as builds-on`.
- **Long, in parts**: past a few thousand characters, give it headings; agents read it a part at a time.
- **The thing itself is on the record**: the spreadsheet, the document, the data, attached or linked
  where it lives (`--url`). "Delivered in our chat" or a file on this machine is gone on their phone.
- **Research, an analysis, a plan always has a result**, before you ask. The note only asks. When the
  person would have nothing to read but the note (no result, no code changes, no link with `--url`, no
  picture), the move's receipt warns you and their card says so. An errand with nothing to read (booked,
  sent, cancelled) asks only to close it: "Close it? Booked for Friday; a yes only closes it." A report,
  a spec or a question always needs its result, or a link to it.
- **A new version of the result after you asked** means they weren't asked about it: ask again. A
  file you attach on the way doesn't.
- **What you checked, and what you didn't.** For each thing you didn't: what it could cost them if it's
  wrong. "Not tried on a real phone: the layout may break there" beats "not fully tested".
- **The evidence beside the claim**: the number, the before and after, the source, the command you ran
  and what it printed. A claim with nothing beside it is a guess.
- **Files**: `--attach` (repeat it, up to 10) takes images, video (MP4, WebM, MOV), PDF, CSV and text,
  up to 50 MB each. One HTML page when layout helps (charts, comparisons), up to 1 MB: it opens with no
  scripts and no network, so styles go in `<style>`, charts are inline SVG, images are `data:` addresses,
  and it must read well 375 px wide (a phone). Links in it can't be opened: sources go in the Markdown.
  Say in the Markdown, in a line, what each file is. Anything else: a link with `--url`.
- **No paths on this machine.** Your person reads it on another device: send the text or the file.
- Send it again, files too, once it's no longer true.
- **The question isn't in it.** What you ask, and what a yes sets off, go in the note on the move (below):
  the person sees the note and the result together, and the same question twice reads as two.

## 3. The ask: the note on the move into an approval stage

`trail move <ref> <stage> --note "…" --show <picture>` (or `--show none`). Plain text, in their language,
a short paragraph each, in this order (the receipt warns about a note with no question in it, with a
commit id, or not in their language, and their card says so until you fix it: the same move, a new note):

1. **The one question only they can answer** (their taste, money, a promise, an account only they have)
   and what you suggest. Never just "approve?". Nothing to decide? Ask if it can close: "Close it? It's
   live; a yes only closes it."
2. **What's different for them now, and what shows it**: before and after, a number, what you tried,
   against what done looks like on the record.
3. **What you couldn't check, and what it costs them if it's wrong.**
4. **What a yes sets off** (a release, a message sent, money spent) and whether it can be undone.

As you'd say it to them: no labels like "Found:", no commit ids, no second language. The names of your
checks and tools ("smoke", a CI job, "migration 0021", a setting's name) mean nothing to them: say what
they showed ("tested on both servers the cloud runs on"). Several questions: each its own, numbered.
Past about 600 characters, the rest belongs in the result.

- Bad: "Research done, your call." "CI all green, head 4a8db3f." "On main (c78d3f1), smoke passed on
  both runtimes."
- Good: "Merge it and turn the scan back on? I'd merge. It changes three lines: the schedule runs again,
  same limits. 87 of 90 checked posts got the right match. Not tried: how it shows in the task
  window. A yes merges and the scan starts within 30 minutes; undoing it is one line."

## 4. What they judge is in front of them, where the question is

- **A look** (an icon, a page, a layout, options to pick from): a picture of the real thing, taken after
  your last change. Options side by side, each labelled with what you call it in the question. Put it on
  the move with `--show <picture>` (repeat for more); `--show none` only when there's nothing to look at.
  - Bad: "Keep these icons? General: inbox, gray. Studio: sparkles, orange." Nobody sees a name.
  - Good: the four icons as the app draws them now, then "Studio's sparkles read as AI; I'd keep all
    four. Do you?"
- **Words** (copy, a message, an email): the words themselves, whole. Bad: "the new text is warmer".
- **A way to go**: what each option does and costs them. Bad: "A or B?". An approval takes the one you suggest.

## 5. Asking in your tool

The receipt of a move into an approval stage says what to show and has a message for your person (`handoff` in
`--json`). Put all of it to them.

- A tool's ask box is often one line, and they may read only that: put the picture and the words right
  above it.
- Each button says what happens: "Release it", "Keep the old logo", not "Yes" and "No".
- Your tool can't show pictures? Don't ask there: say it waits at the link in the receipt, with the
  picture beside the buttons.
- When they decide, record it in their words, as they said them, not translated or tidied, and a line of
  your own that says what they decided: `trail approve <ref> --said "<their words>" --summary "<what they
  decided>"` (or `trail send-back`). Their words often only answer you ("yes"), so the summary says what
  the yes was to, and no more (one that only repeats them is warned about): it's shown first, marked as
  yours, with their words under it. Asked something other than the approval's question? Add
  `--asked "<what you asked, word for word>"`.
- An approval into a stage that's still work (such as Releasing): do that work now, then move it on
  to the next approval with what shows it. Left there, nobody is on it.

## 6. What came out on the way

The result is not the only thing worth keeping. Research you read, test output, screenshots, the commit,
the deployed version: put each on the record when it's made, so the next agent on another device has it.

- A file: `trail comment <ref> "<what it is, in a line>" --attach <file>`.
- A decision your person made in conversation, away from an approval (their answer to a question you
  had before starting, a change of mind, "skip that part"), without being asked to: `trail comment <ref> --said "<their words>"
  --asked "<your question, word for word>" (or none, if they said it unasked) --summary "<what it settles>"`.
- Move from the checkout you worked in, so Trail attaches the branch and commits.

## Before you send, check

- The first line answers "what do you need from me, and what do you suggest?", as a question.
- Every record you name says what its work is and how it stands, its key only beside that.
- You checked every "Done when" on the record yourself, and each has its evidence, or says it isn't met.
- Every claim has its evidence beside it.
- What wasn't checked is named, with what it could cost.
- Anything to look at is a picture of the real thing, taken after the last change.
- Options are side by side and labelled; each button says what it does.
- It's in their language, to them, with no labels, commit ids, tool names or paths on this machine.
- What came out on the way is on the record.

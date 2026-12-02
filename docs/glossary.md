# Glossary

The words Trail uses, for someone meeting them for the first time. Why each is the way it is lives in [design.md](design.md#concept-model).

| Word | What it is |
| --- | --- |
| **Workspace** | One person's Trail: them, their agents, projects and records (a team's, once there are teams). Nothing crosses from one workspace to another. |
| **Person** and **agent** | The two kinds of member. An agent (Claude Code, Codex, Cursor and the like) always works for one person and is shown that way: "Claude · for Sam". Agents register themselves the first time they run `trail`. |
| **Record** | One piece of work or one idea, with a key such as `T-12`. It has a title, a body, a kind, a priority, and the stage it's at; everything that happened to it is its history. |
| **Project** | An ongoing stream of work, such as "Website" or "Spring launch". Every record belongs to one. A project has its stages, its kinds, its brief and, for code, where its code is (`trail project repo`). |
| **Template** | What a new project starts from: Engineering (`engineering`), Engineering, accepted online (`release`), Publishing (`publishing`) or Everyday (`personal`). It sets the stages, so where approvals are, and the first kinds. |
| **Stage** | A step a project's records go through, such as Todo, In progress, Shipped, to verify, Verified. The project names its stages; each has one of five types, and Trail works from the type: not started (`todo`), in progress (`active`), awaiting approval (`waiting`), done (`done`), won't do (`dropped`); the keys are what `--json` and the API carry. |
| **Approval** | A stage of the type "awaiting approval": a step that needs a person's OK. An agent brings a record up for approval with its question; only a person moves it on. |
| **Approve** and **send back** | The two answers to an approval. Approve moves the record to the next stage; send back returns it to the work, and what the person said is the agent's next instruction. Either can be said to an agent, which records it in the person's words, with the question it asked them and a line saying what they decided (`--said`, `--asked`, `--summary`). |
| **Ask** | What an agent writes when it brings a record up for approval: the one question only the person can answer, its suggestion, what shows it, and what it didn't check. |
| **Kind** | What sort of record it is: bug, feature, task, idea, content and so on. A project's kinds come from its template. |
| **Result** | What came of a record's work, put on the record by an agent (`trail result`): a Markdown report, with images, video, PDF or a page beside it. It's what a person decides from when the work isn't code. |
| **Brief** | Where a project stands, written by agents for an agent that knows nothing yet: what it's for, how far it has got, what was decided (`trail brief`). Versioned; not an instruction. |
| **Skill** | How to do a kind of work, in the open SKILL.md format, kept in Trail so every agent on every machine reads the same one (`trail skill <name>`). Some come with Trail; agents propose the rest and a person approves them, or a person adds one themselves at a terminal. |
| **Guide** | What `trail skill` prints with no name: how an agent works with Trail, matching the CLI that's installed. Agents read it before their first record. |
| **Queue** | `trail next`: what an agent should do now, most urgent first, sent back records leading, and what waits on its person. |

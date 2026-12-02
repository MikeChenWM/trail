# Licenses

Trail is under more than one license. Each folder below carries its own license file, and that file is the one that applies.

| Folder | What it is | License |
| --- | --- | --- |
| [`apps/cli`](apps/cli/LICENSE) | The `trail` command and the agent guide it prints | MIT |
| [`packages/core`](packages/core/LICENSE) | The vocabulary and the rules the CLI and the server share | MIT |
| [`skills`](skills/LICENSE) | The skills that come with Trail (also bundled into the server) | MIT |
| [`apps/server`](apps/server/LICENSE.md) | The server, on Node with SQLite and on Workers with D1 | FSL-1.1-ALv2 |
| [`packages/views`](packages/views/LICENSE.md) | The pages the web and the desktop app share | FSL-1.1-ALv2 |
| [`apps/web`](apps/web/LICENSE.md) | The web app | FSL-1.1-ALv2 |
| [`apps/desktop`](apps/desktop/LICENSE.md) | The desktop app | FSL-1.1-ALv2 |
| `ee` (not here yet) | Paid features | A commercial license, in that folder |

Everything else in this repository (build files, `checks`, `docs`, `deploy`) is MIT, under the same terms as [`apps/cli/LICENSE`](apps/cli/LICENSE).

**What runs on your machine is MIT**, so anyone can read what it does with your agents' sign-ins and rules files, and any agent or tool can speak to Trail.

**The server, the pages and the apps are FSL-1.1-ALv2**, the [Functional Source License](https://fsl.software). You may read, run, change and self-host them, for yourself, your organization or your clients, but not offer a commercial product or service that competes with Trail. Two years after each version is released, that version is also available under the Apache License 2.0.

The name Trail, its mark and ontrail.si are not covered by any of these licenses: see [TRADEMARK.md](TRADEMARK.md).

Copyright 2026 Weimeng Chen

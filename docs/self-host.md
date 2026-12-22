# Self-hosting Trail

Trail runs as one Docker container: the server, the web app, and the CLI it hands out. Data is one
SQLite file in a volume. Every device and agent only needs the server's address; they all connect
out to it, so nothing has to reach into anyone's machine.

## What you need

- A Linux machine with Docker (and the Compose plugin).
- A domain name for it, e.g. `trail.example.com`.
- One of:
  - **The machine has a public address**: point the domain's DNS (an A/AAAA record) at it, and
    open ports 80 and 443. Caddy gets the HTTPS certificate by itself.
  - **It doesn't** (home network, a sandbox, behind NAT): use a Cloudflare Tunnel. The tunnel
    connects out to Cloudflare; no ports to open.

## Start it

Clone the source onto the machine and start in its `deploy` folder:

```sh
git clone https://github.com/MikeChenWM/trail.git
cd trail/deploy
cp .env.example .env   # set TRAIL_DOMAIN (and TUNNEL_TOKEN for a tunnel)
docker compose --profile caddy up -d     # public address
# or
docker compose --profile tunnel up -d    # Cloudflare Tunnel
docker compose logs trail                # shows the one-time setup link
```

### With a Cloudflare Tunnel

1. In the Cloudflare dashboard: Zero Trust → Networks → Tunnels → Create a tunnel (Cloudflared).
2. Copy the tunnel's token into `TUNNEL_TOKEN` in `.env`.
3. Add a public hostname: your `TRAIL_DOMAIN` → service `http://trail:8787`.

### Google sign-in (optional)

Without it, people sign in with email and password. To add "Continue with Google":

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials): Create credentials →
   OAuth client ID → Web application.
2. Authorized redirect URI: `https://<TRAIL_DOMAIN>/api/v1/auth/google/callback`.
3. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then
   `docker compose up -d`.

Google only vouches for an email. Someone signing in with Google gets in only if that email
already belongs to a person here, or they came through a setup or invite link.

## First run

The server's log has a one-time link (valid 7 days):

```
trail: not set up yet. Open this one-time link to create your workspace:
  https://trail.example.com/signin#…
```

Until then, opening the address only says where that link is. Open it in your browser, enter the workspace name and its record prefix, then continue with Google or
set your name, email and password. You become the workspace's admin, signed in on that browser. Lost the link? Restart the container for a new one, or
run `docker compose exec trail trail-server setup-link`.

## Sign in everywhere else

**In a browser, on any device** (computer or phone): open your Trail address and sign in with
Google or your email and password.

- **Another computer or a Linux machine** (the CLI):
  ```sh
  curl -fsSL https://trail.example.com/install | sh
  ```
  It installs `trail` under `~/.local` (it needs Node.js 20+), links it from a folder on your PATH (or
  ends with the line to run when there is none) and runs `trail login`, which shows a
  code and a link; open the link in a browser (any device), sign in if asked, and approve. Your
  password never goes through the terminal. The same line is in Settings → Agents → *Trail for your
  agents*, to copy.
- **The desktop app** (macOS: build it with `pnpm --filter @trail/desktop dist`, then open
  `apps/desktop/release/trail-mac-<arch>.dmg`): enter the server's address and choose *Sign in with
  your browser*. It isn't signed yet, so macOS refuses the first open: System Settings → Privacy &
  Security offers *Open Anyway*.
- **Teammates**: Settings → Members → *Invite someone* (admins), or
  `docker compose exec trail trail-server invite --workspace <prefix>`. Each invite works once.
- **Forgot a password**: an admin opens Settings → Members → *Reset password* and sends the link. If
  no admin can sign in: `docker compose exec trail trail-server reset-link --email <email>`.

## Agents

On any machine where agents run (including the server itself), install the CLI and sign in as the
person the agents work for. The first time an agent runs `trail` (inside Claude Code, Codex,
Cursor…) it registers itself under that person; nothing else to set up. Agents on the server's own
machine can use `http://localhost:8787` as the address.

## Move a workspace here, or away

A workspace on the cloud, on another server or in the Trail app on one computer comes here in one step.
Set this server up first (the setup link above), so you have a workspace of your own that's still
empty; then, on the machine signed in where the workspace is now:
```sh
trail workspace move https://trail.example.com
```
It asks you to approve a sign-in here, then brings every record with its history, results, files and
skills into your empty workspace, which keeps its name and prefix (every old key still opens its record),
and that machine's `trail` and agents use this server from then on. Where it was keeps a copy to read,
and tells anyone still signed in there where it went; moving back later goes into that copy, so there's
never two. Nobody's sign-in comes along: others sign in again. Moving away works the same, from here to
the cloud or another server.

## Back up and upgrade

- **Back up** while it runs (a consistent copy of the SQLite file, next to it in the volume, and the files
  folder, whose files never change once they're there):
  ```sh
  docker compose exec trail trail-server backup
  docker compose cp trail:/data/backup-<date>.db .
  docker compose cp trail:/data/files .
  ```
- **Upgrade**: `git pull && docker compose up -d --build`. Migrations run on start. CLIs then see that
  the server has a newer version and say `trail upgrade`.
- **After changing the database by hand** (a record's history edited, rows put back from a copy), what lists
  show of each record is made anew from its history: `docker compose exec trail trail-server rebuild-cache`.
- **Once, after upgrading from a version that kept pages and small images in the database**:
  `docker compose exec trail node /app/files-to-r2.mjs` moves them to the files folder, checking each copy
  before it clears the row (`--dry-run` first says how many). Until then they're read from where they are.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `TRAIL_PUBLIC_URL` | from the request | The address in links and the install script (compose sets it from `TRAIL_DOMAIN`) |
| `TRAIL_DB` | `/data/trail.db` | The SQLite file |
| `TRAIL_FILES` | `/data/files` | Every file that comes with results, comments and questions (the database keeps their names and sizes) |
| `PORT` | `8787` | |
| `HOST` | `0.0.0.0` | The address it listens on |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | | Turn on "Continue with Google" |
| `TRAIL_SIGNUP` | off | `open`: anyone with a Google account gets a workspace of their own, and Google is the only way in: no passwords, and no invites, members or reset links shown. Off, people come in by setup and invite links. It counts sign-ups per address from `X-Forwarded-For`, so put it behind a proxy that sets it |
| `TRAIL_STORAGE_MB` | no limit | How many MB of files each workspace may keep |
| `TRAIL_DB_LIMIT_MB` | no limit | Past how many MB the database takes only short writes (up to 4,000 characters of text; files and moves still go), refused with `database_full`. From 80% of it, `trail status` says how full it is |
| `TRAIL_OPERATOR_WORKSPACE` | | With `TRAIL_SIGNUP=open`, the id of the one workspace that `trail status` tells how full the database is; otherwise everyone is told |
| `TRAIL_OPERATOR_STORAGE_MB` | `TRAIL_STORAGE_MB` | How many MB of files that workspace may keep |

# Releasing Trail

Pushing a `v*` tag is the only way to release (design.md, [Releases](design.md#releases)). The tag is the version of the macOS app, of the CLI inside it and of the CLI the server hands out: `apps/cli/scripts/version.mjs` reads it, from `TRAIL_VERSION` in the workflow or from the tag on the commit being built. The workflow, `.github/workflows/release.yml`, runs the checks, builds the app for Apple silicon and Intel on a macOS runner (`apps/desktop/scripts/package.mjs`), signs and notarizes it, checks it, uploads it to a draft release, downloads every file again and compares it, and only then publishes the release as Latest (`apps/desktop/scripts/release.mjs`). Installed apps update to Latest, and from then on the landing's Download for Mac button points at it; until then it gets a preview from ontrail.si (below).

Every release, a preview too, first adds its version to [CHANGELOG.md](../CHANGELOG.md): a heading with the version and the day, and under it what was under Unreleased, as people and their agents notice it, not as commits.

Without the signing secrets the workflow still builds, unsigned, says so in the run's summary, and leaves the release a draft: macOS refuses an unsigned app downloaded from the web, and it couldn't update itself.

## A preview before the Apple account

Until 0.1.0, the landing's Download for Mac gets a preview the cloud hands out (design.md, [Releases](design.md#releases)): signed ad hoc, not by Apple, named `0.1.0-preview.<n>`, and not updating itself. To put out the next one, signed in to the cloud's Cloudflare account:

1. The number: one more than what `curl -s https://ontrail.si/download/mac.json` says (1 when it answers 404).
2. In a pull request here, put the number and today's date on CHANGELOG.md's Unreleased (above), and merge it.
3. Build both Macs' apps: `TRAIL_VERSION=0.1.0-preview.<n> pnpm --filter @trail/desktop dist --arch arm64,x64`. It says NOT SIGNED by Apple, only ad hoc.
4. The first time only, in `apps/server`: `npx wrangler r2 bucket create trail-downloads`, then deploy the cloud (below), which binds it.
5. `pnpm --filter @trail/desktop preview:upload` puts both .dmg files in the bucket, then the file that names them, and downloads them again from ontrail.si to compare. Previews already out see the new one within four hours of their last look, or within the hour once the Mac wakes or the app comes to the front (from preview.7 on; before, four hours while open): from preview.5 on, in the sidebar and in Settings, and their `trail next` says where it is; preview.4 and before, only in Settings.
6. Download it from the landing in a browser and open it the way the landing says: macOS refuses it once, and Privacy & Security offers Open Anyway.

To see what a preview says about a newer one before handing it out, start a copy with `TRAIL_DOWNLOADS_URL` set to a server of your own whose `/download/mac.json` names a later version (with its own `TRAIL_CONFIG`, `--user-data-dir` and `HOME`); the app and the `trail` it carries look there instead of ontrail.si.

## Once the maintainer's Apple Developer account is ready

The account is an individual one, so the maintainer is its Account Holder: only they can make the Developer ID certificate. Each value below goes in the repository's Actions secrets (Settings, Secrets and variables, Actions), or with `gh secret set <NAME> --repo MikeChenWM/trail`.

1. **The certificate.** On the Mac, Keychain Access, Certificate Assistant, Request a Certificate From a Certificate Authority, saved to disk. At developer.apple.com, Certificates, the plus button, Developer ID Application (G2 Sub-CA), upload that request, download the certificate and open it so it lands in the login keychain. In Keychain Access, under My Certificates, export "Developer ID Application: <name> (<team>)" with its private key as a .p12 with a password.
   - `CSC_LINK`: the .p12 in base64 (`base64 -i trail.p12 | pbcopy`).
   - `CSC_KEY_PASSWORD`: its password.
2. **The notary's key.** At App Store Connect, Users and Access, Integrations, App Store Connect API, Team Keys, generate a key with Developer access. The .p8 downloads only once.
   - `APPLE_API_KEY`: the whole text of the .p8, its first line to its last.
   - `APPLE_API_KEY_ID`: the key's ID, beside it in the list.
   - `APPLE_API_ISSUER`: the Issuer ID above the list.
3. `APPLE_TEAM_ID`: the Team ID at developer.apple.com, Account, Membership details.

With all six set, a build is signed with the hardened runtime and `apps/desktop/build/entitlements.mac.plist`, notarized, and checked with `codesign`, `spctl` and `stapler` before it goes up. With any missing, it's unsigned.

## Cutting v0.1.0

1. On `main`, with everything for the release merged, CHANGELOG.md's Unreleased among it as 0.1.0 with its date: in the private repository, `pnpm screenshots` to bring what the landing page draws its pictures of Trail from, its scenes and its link previews in step with the app as it is now (commit them there if they changed); here, `pnpm typecheck`, `pnpm test`, and smoke on both runtimes (`bash apps/server/scripts/smoke.sh`, then with `SMOKE_RUNTIME=worker`).
2. Tag `main` here, in `MikeChenWM/trail`, with the secrets above set once. The workflow runs where the tag is pushed.
   ```bash
   git tag -a v0.1.0 -m "Trail 0.1.0"
   git push origin main v0.1.0
   ```
3. Follow the run: `gh run watch --repo MikeChenWM/trail`. Notarizing can take a while; the macOS job allows 90 minutes.
4. Point the landing's Download for Mac buttons and the lines under them (`apps/site/landing.html`) at the release's files again, and have `/download` (`apps/server/src/downloads.ts`) hand out or send to them, so previews already out get the signed app.
5. Check the release: `gh release view v0.1.0 --repo MikeChenWM/trail` says Latest and lists, for each Mac, `trail-mac-<arch>.dmg`, `trail-0.1.0-mac-<arch>.zip`, their `.blockmap`s, and `latest-mac.yml`. On a Mac, download the .dmg from the landing's button, open Trail: no warning from macOS. In a new terminal, `trail --version` says 0.1.0.
6. Deploy the cloud from the tag, so it hands out the same CLI: `git checkout v0.1.0`, then the steps below. `pnpm build:pages` makes the CLI's `version.txt` read 0.1.0.

## Deploying the cloud

For the maintainers of ontrail.si, from the private repository with this `main` merged in, signed in to its Cloudflare account (`npx wrangler login` in `apps/server`). A self-hosted server upgrades as [self-host.md](self-host.md#back-up-and-upgrade) says.

1. Smoke on both runtimes passes on what you deploy: `bash apps/server/scripts/smoke.sh`, then with `SMOKE_RUNTIME=worker`.
2. `pnpm screenshots`, so the landing's pictures, scenes and link previews match what ships (commit them if they changed).
3. `pnpm build:pages`: the app, then the cloud's site (`apps/site`) into the same folder.
4. In `apps/server`, when migrations changed: `npx wrangler d1 migrations apply DB --remote --env production`.
5. In `apps/server`: `npx wrangler deploy --env production`.

## When it goes wrong

- **Unsigned, or a check failed:** the release is still a draft. Fix the secrets or the cause on `main`, then re-run the failed jobs of that run; the upload replaces the draft's files. A change to the code means a new tag.
- **Published:** a published release is never changed. Fix forward with the next patch version. Latest never moves back: a release older than Latest is published without becoming it.
- **Locally:** `pnpm --filter @trail/desktop dist` builds this Mac's architecture, signed ad hoc unless the secrets are in the environment, and checks it the same way; `pnpm --filter @trail/desktop dist:install` also puts it in /Applications.

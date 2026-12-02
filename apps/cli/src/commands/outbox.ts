// trail outbox: new records waiting here while the server couldn't be reached (outbox.ts keeps them).
import type { Ctx } from "../lib/context.ts";
import { usage } from "../lib/errors.ts";
import { ago, print } from "../lib/format.ts";
import { call, sendWaiting } from "../lib/http.ts";
import { profile } from "../lib/identity.ts";
import * as saved from "../outbox.ts";

/** `trail outbox`: new records waiting here for the server; send or drop them. */
export async function outbox(ctx: Ctx) {
  const sub = ctx.args[1];
  const all = saved.waiting();
  if (sub === "drop") {
    const w = all.find((x) => x.id === ctx.args[2]);
    if (!w) usage("not_waiting", `Nothing waiting here is called "${ctx.args[2] ?? ""}". See trail outbox.`);
    saved.forget(w);
    print(ctx, { dropped: w.id }, () => `Dropped "${w.input.title}".`);
    return;
  }
  const p = await profile(ctx);
  if (sub === "send") {
    // On request what this sign-in saved goes, also what was refused or saved before it signed in again here.
    // What another sign-in saved goes only as that one (--profile): it may be another person's workspace.
    ctx.outboxTried = true;
    await call(ctx, "GET", "/me");
    await sendWaiting(ctx, p, sameSignIn(p), (s) => console.error(`trail: ${s}`));
    const left = saved.waiting();
    print(ctx, { waiting: left.map(outboxEntry) }, () => (left.length ? `${left.length} still waiting. See trail outbox.` : "Nothing waiting."));
    return;
  }
  if (sub) usage("unknown_subcommand", "trail outbox [send|drop <id>]");
  print(ctx, { waiting: all.map(outboxEntry) }, () =>
    all.length
      ? all
          .map((w) => {
            const why =
              w.refused ??
              (saved.isMine(w, p)
                ? "goes out with your next command that gets through"
                : sameSignIn(p)(w)
                  ? "saved before this sign-in signed in again: trail outbox send"
                  : `saved under the sign-in ${w.profile} (${w.url}): trail outbox send --profile ${w.profile}`);
            const where = w.input.project ?? (w.checkout ? `made in ${w.checkout.root ?? w.checkout.remote}` : "");
            return `${w.id}  ${w.input.title}${where ? ` · ${where}` : ""} · ${ago(w.saved_at)}\n              ${why}`;
          })
          .join("\n")
      : "Nothing waiting.",
  );
}

/** Saved under this sign-in's name and server, whichever of its logins it was. */
const sameSignIn = (p: { name: string; url: string }) => (w: saved.Waiting) => w.profile === p.name && w.url === p.url;

/** An outbox entry as --json shows it: no trace of the sign-in. */
function outboxEntry(w: saved.Waiting) {
  const { signed_in_as: _, ...rest } = w;
  return rest;
}

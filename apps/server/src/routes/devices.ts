// Signing in other devices and people: one-time links, approving a device code, a password, and where a person is signed in.
import type { Hono } from "hono";
import { setPasswordInput, signInLinkInput, clientOn } from "@trail/core";
import { actorOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import { GOOGLE_ONLY, accountByEmail, approveDevice, createLink, findDevice, publicUrl, signupOn } from "../signin";
import { hashPassword, verifyPassword } from "../password";
import * as store from "../store";

export function registerDevices(api: Hono<AppEnv>) {
  // ---- signing in other devices and people ---------------------------------------------
  // A person makes a one-time link: "device" signs themselves in elsewhere (the QR a phone scans),
  // "invite" lets someone new join (admins only). Approving a device code signs in a CLI or desktop app.

  api.post("/sign-in-links", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human")
      return fail(
        c,
        403,
        "people_only",
        "This is an agent's sign-in, and only a person signs in a device or invites someone. Your person signs in on their own device; to show them a record, hand on its address.",
      );
    const body = await parseBody(c, signInLinkInput);
    if (!body.ok) return body.res;
    const { kind } = body.data;
    if (kind === "reset" && signupOn(c)) return fail(c, 403, "google_only", GOOGLE_ONLY);
    if (kind === "invite" && signupOn(c))
      return fail(c, 403, "no_invites", "Sharing a workspace isn't offered here yet: a workspace is one person's and their agents'.");
    if (kind !== "device" && a.role !== "admin")
      return fail(
        c,
        403,
        "admins_only",
        kind === "invite" ? "Only a workspace admin can invite people." : "Only a workspace admin can reset someone's password.",
      );
    let principalId: string | undefined = kind === "device" ? a.id : undefined;
    if (kind === "reset") {
      // Only a person in this workspace; agents have no password.
      const target = body.data.principal_id
        ? await c.env.DB.prepare(`SELECT id FROM principals WHERE id = ? AND workspace_id = ? AND kind = 'human' AND account_id IS NOT NULL`)
            .bind(body.data.principal_id, a.workspaceId)
            .first<{ id: string }>()
        : null;
      if (!target) return fail(c, 404, "not_found", "No such person in this workspace.");
      principalId = target.id;
    }
    const link = await createLink(c.env.DB, kind, { workspaceId: a.workspaceId, principalId, createdBy: a.id });
    return c.json({ url: `${publicUrl(c)}/signin#${link.code}`, expires_at: link.expiresAt }, 201);
  });

  api.get("/device/:code", async (c) => {
    if (actorOf(c).kind !== "human") return fail(c, 403, "people_only", "Only people approve sign-ins.");
    const row = await findDevice(c.env.DB, c.req.param("code"));
    if (!row) return fail(c, 404, "not_found", "No sign-in request has this code. Check it, or start again on the device.");
    const state = row.used_at ? "used" : row.expires_at <= new Date().toISOString() ? "expired" : row.approved_at ? "approved" : "waiting";
    return c.json({
      device: {
        client: row.client,
        created_at: row.created_at,
        state,
        agent: row.agent_client ? { client: clientOn(row.agent_client, row.agent_host), host: row.agent_host } : null,
      },
    });
  });

  api.post("/device/:code/approve", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only people approve sign-ins.");
    if (!(await approveDevice(c.env.DB, c.req.param("code"), a.id)))
      return fail(c, 410, "expired_token", "This sign-in request expired or was already approved. Start again on the device.");
    return c.json({ ok: true });
  });

  // Set or change your password, on a server of one's own. People who joined with Google or a link may have
  // none yet, and maybe no email either; the first time they set one, they also give their email.
  api.post("/me/password", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Agents sign in through their person; they have no password.");
    if (signupOn(c)) return fail(c, 403, "google_only", GOOGLE_ONLY);
    const body = await parseBody(c, setPasswordInput);
    if (!body.ok) return body.res;
    const db = c.env.DB;
    const acc = await db
      .prepare(`SELECT ac.id, ac.email, ac.password_hash FROM principals p JOIN accounts ac ON ac.id = p.account_id WHERE p.id = ? AND p.workspace_id = ?`)
      .bind(a.id, a.workspaceId)
      .first<{ id: string; email: string | null; password_hash: string | null }>();
    if (!acc) return fail(c, 404, "not_found", "This person has no account.");
    if (acc.password_hash && !(await verifyPassword(body.data.current_password ?? "", acc.password_hash)))
      return fail(c, 403, "wrong_current_password", "Your current password is wrong.");
    const email = acc.email ?? body.data.email;
    if (!email) return fail(c, 400, "invalid_input", "Add your email: it's what you sign in with.");
    if (!acc.email) {
      const other = await accountByEmail(db, email);
      if (other && other.id !== acc.id) return fail(c, 409, "email_taken", `${email} already belongs to another account.`);
    }
    await db
      .prepare(`UPDATE accounts SET email = ?, password_hash = ? WHERE id = ?`)
      .bind(email, await hashPassword(body.data.password), acc.id)
      .run();
    return c.json({ ok: true, email });
  });

  // Where the person is signed in, and signing a lost or old device out.
  api.get("/sessions", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Agents have no devices; your person stops or resumes you.");
    return c.json({ sessions: await store.listSessions(c.env.DB, a.workspaceId, a.id, a.tokenId) });
  });

  api.delete("/sessions/:id", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Agents have no devices; your person stops or resumes you.");
    if (!(await store.revokeSession(c.env.DB, a.workspaceId, a.id, c.req.param("id"))))
      return fail(c, 404, "not_found", "No such sign-in of yours, or it is already signed out.");
    return c.json({ ok: true });
  });
}

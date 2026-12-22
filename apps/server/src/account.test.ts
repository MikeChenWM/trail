import { expect, it } from "vitest";
import { storageLimit } from "./account";
import type { Env } from "./auth";

it("only the workspace that runs the cloud keeps more files than everyone else", () => {
  const env = { TRAIL_STORAGE_MB: "1000", TRAIL_OPERATOR_WORKSPACE: "ours", TRAIL_OPERATOR_STORAGE_MB: "10000" } as Env;
  expect(storageLimit(env, "ours")).toBe(10_000_000_000);
  expect(storageLimit(env, "theirs")).toBe(1_000_000_000);
  expect(storageLimit({ ...env, TRAIL_OPERATOR_STORAGE_MB: undefined }, "ours")).toBe(1_000_000_000);
  expect(storageLimit({ TRAIL_OPERATOR_STORAGE_MB: "10000" } as Env, "theirs")).toBeNull();
});

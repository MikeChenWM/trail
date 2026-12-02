// A notification is read on its own, often on a lock screen: each record it names says what its work is, not its key alone.
import { pieceOf, type PieceMember } from "@trail/core";
import { describe, expect, it } from "vitest";
import { pieceNewsBody } from "./notify";

const m = (number: number, title: string, state: PieceMember["state"]): PieceMember => ({ number, key: `T-${number}`, title, state });

describe("a piece of work's notification", () => {
  it("names what got stuck by what it is", () => {
    const piece = pieceOf(1, [m(1, "One person until teams", "moving"), m(3, "Cut the CLI clean", "stuck")]);
    expect(pieceNewsBody({ why: "stuck", piece, stuck: [piece.members[1]!] })).toBe('Stuck in T-1: T-3 "Cut the CLI clean"');
  });
});

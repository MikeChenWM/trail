import type { SkillFile } from "@trail/core";

/** Each skill in skills/, its files SKILL.md first, and the hash of what they say. */
export function builtins(): { name: string; files: SkillFile[]; hash: string }[];
export function render(skills: { name: string; files: SkillFile[] }[], changes: Record<string, { version: number; date: string; note: string }[]>): string;

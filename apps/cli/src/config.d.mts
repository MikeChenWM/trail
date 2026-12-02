/**
 * `agent` is set on profiles the CLI registered for an agent (its client id). `language` is the person's
 * language, kept at sign-in so what the CLI says to them comes in it (words.ts); `time_zone` theirs too.
 */
export interface Profile {
  url: string;
  token: string;
  agent?: string;
  language?: string;
  /** On an agent's sign-in: its person's time zone, as Trail last said it, so times read on their clock. */
  time_zone?: string;
  /** Its workspace's record prefix (the T in T-12), so a key from that workspace can point to this sign-in. */
  prefix?: string;
}
export function configPath(): string;
export interface Config {
  profiles: Record<string, Profile> /** Agent tools the person took trail's rules out of. */;
  rules_off?: string[];
  /** The trail that last put its words in the tools' rules files (keepRulesCurrent). */
  rules_written?: string;
  /** The model each agent session said it is ("session:<id>"), or a sign-in's where no session is detected ("sign-in:<profile>"). */
  models?: Record<string, { model: string; at: string }>;
}
export function loadConfig(): Config;
export function updateConfig(change: (cfg: Config) => void): string;
export function saveProfile(name: string, profile: Profile): string;
export function writeWhole(path: string, text: string, mode?: number): void;
export function resolveProfile(name?: string): (Profile & { name: string }) | null;

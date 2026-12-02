// How a command fails: one shape, the CLI's own and the server's alike. A stable code, what went wrong, what
// to do next, and an exit code agents can tell apart (trail help lists them). Printed as
// `error[<code>]: <what went wrong> <what to do next>`, and with --json as {error: {code, message, next}}.

/** What --json prints for a failure. `next` is null only when the message itself says what to do. */
export interface ErrorBody {
  code: string;
  message: string;
  next: string | null;
  details?: unknown;
}

export const EXIT = { error: 1, usage: 2, notAllowed: 4, unreachable: 5 } as const;

export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly next: string | null;
  /** What the server or the check adds: what's missing from an ask, the fields that didn't fit. */
  readonly details: unknown;
  /** The server's status, when it's the server that refused. */
  readonly status: number | undefined;
  constructor(code: string, message: string, o: { exit?: number; next?: string | null; details?: unknown; status?: number } = {}) {
    super(message);
    this.code = code;
    this.exitCode = o.exit ?? EXIT.error;
    this.next = o.next ?? null;
    this.details = o.details;
    this.status = o.status;
  }

  /** The error as printed: the code first, then what went wrong and what to do. */
  get line(): string {
    return errorLine(this.body);
  }

  get body(): ErrorBody {
    return { code: this.code, message: this.message, next: this.next, ...(this.details === undefined ? {} : { details: this.details }) };
  }
}

export function errorLine(e: ErrorBody): string {
  const next = e.next ? (e.message.includes("\n") ? `\n${e.next}` : ` ${e.next}`) : "";
  return `error[${e.code}]: ${e.message}${next}`;
}

/** A command used the wrong way (exit 2). */
export function usage(code: string, message: string, next?: string): never {
  throw new CliError(code, message, { exit: EXIT.usage, next });
}

/** Whether a message already tells the reader what to run or pass, so it needs no pointer to help. */
export const saysWhatToDo = (s: string) => /\btrail [a-z]|(^|[\s(])--[a-z]/.test(s);

/** Error codes that mean "not yours to do" rather than "something broke". */
const NOT_ALLOWED = new Set([
  "not_yours",
  "person_needed",
  "agents_only",
  "people_only",
  "workspace_moved",
  "awaiting_approval",
  "approval_ahead",
  "agent_stopped",
  "agent_deleted",
  "not_owner",
  "admins_only",
]);

/** Names typed that the server knows nothing by (404, though what's wrong is what was typed). */
const NOT_A_NAME = new Set(["unknown_stage", "unknown_project", "unknown_kind", "ambiguous_stage", "ambiguous_project"]);

/**
 * The exit code for the server's answer. What was typed wrong (400, 422, or a name nothing answers to) is
 * a usage error, exit 2, like the CLI's own.
 */
export const exitFor = (code: string, status?: number) =>
  NOT_ALLOWED.has(code) ? EXIT.notAllowed : status === 400 || status === 422 || NOT_A_NAME.has(code) ? EXIT.usage : EXIT.error;

/** The server couldn't be reached. `sent` is true when the request may have arrived anyway. */
export class UnreachableError extends CliError {
  constructor(url: string, sent: boolean) {
    super(
      "unreachable",
      sent ? `Lost the connection to ${url} before it answered, so this may have gone through.` : `Can't reach ${url}. Nothing was changed.`,
      {
        exit: EXIT.unreachable,
        next: sent
          ? 'Run it again: a write to a record that went through says "Already" and isn\'t done twice.'
          : "Try again; trail doctor checks the address.",
        details: { may_have_gone_through: sent },
      },
    );
  }
}

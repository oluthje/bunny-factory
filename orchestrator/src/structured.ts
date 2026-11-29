// Structured output from a Claude Code session (`claude -p … --json-schema`): the run's own,
// resumed, or a fresh one given the files it answers from. Pure: no I/O. Used by every task's
// structured pass and its follow-up (functions/run-ticket.ts).
import { z } from "zod/v4";
import { shQuote } from "./logic.ts";

/**
 * The JSON Schema handed to `claude --json-schema`: the zod schema is the one place the shape lives.
 * Without the `$schema` key zod adds: Claude Code rejects the whole schema over the draft 2020-12 URL.
 */
export function toCliJsonSchema(schema: z.ZodType): string {
  const { $schema: _, ...json } = z.toJSONSchema(schema);
  return JSON.stringify(json);
}

/**
 * The structured output from a pass's `claude --output-format json` result, validated again here:
 * the CLI checks the shape, and this also catches a missing or garbled result.
 * `pass` names the pass in errors ("The extraction pass"), `noun` what it returns ("comments").
 */
export function parseStructuredOutput<T>(
  resultJson: string,
  schema: z.ZodType<T>,
  names: { pass: string; noun: string },
  stderr = "",
): { ok: true; value: T } | { ok: false; error: string } {
  const { pass, noun } = names;
  if (!resultJson.trim()) {
    const why = stderr.trim().slice(0, 500);
    return { ok: false, error: why ? `${pass} wrote no result: ${why}` : `${pass} wrote no result.` };
  }
  let result: unknown;
  try {
    result = JSON.parse(resultJson);
  } catch {
    return { ok: false, error: `${pass}'s result is not JSON.` };
  }
  const { structured_output: output, subtype } = (result ?? {}) as { structured_output?: unknown; subtype?: unknown };
  if (output === undefined) {
    return { ok: false, error: `${pass} returned no structured output${typeof subtype === "string" ? ` (${subtype})` : ""}.` };
  }
  const parsed = schema.safeParse(output);
  if (!parsed.success) return { ok: false, error: `${pass}'s ${noun} are invalid: ${z.prettifyError(parsed.error)}` };
  return { ok: true, value: parsed.data };
}

/** Extra attempts after the first, each fed the last attempt's error. */
export const STRUCTURED_RETRIES = 2;

/** The prompt for a retried pass: the same session, told what was wrong with its last answer. */
export function structuredRetryPrompt(error: string, ask: string): string {
  return [
    "Your last answer couldn't be used:",
    "",
    error,
    "",
    `${ask} Answer from what you have already read, with no tool calls.`,
  ].join("\n");
}

/**
 * The shell for one attempt of a structured pass, run in `~/bunny`. `prompt` is the pass's question,
 * or on a retry the retry prompt. Without `fresh`, it resumes the run's session (its id read from
 * `transcript`). With `fresh`, it starts a new session given the pass's own prompt, then each file
 * in a `<file path="…">` block, then the retry prompt on a retry: the run's context is never
 * loaded, so it is never written to the cache again.
 */
export function passCommand(a: {
  prompt: string;
  /** The pass's first prompt: a fresh retry asks it again, with the files, before the retry prompt. */
  firstPrompt: string;
  retry: boolean;
  fresh: readonly string[] | null;
  schema: string;
  out: string;
  stderr: string;
  transcript: string;
}): string {
  const claude = `claude -p --tools "" --output-format json --json-schema "$(cat ${shQuote(a.schema)})"`;
  const sink = `> ${shQuote(a.out)} 2> ${shQuote(a.stderr)}`;
  if (a.fresh) {
    const files = a.fresh.map((f) => `printf '\\n\\n<file path="%s">\\n' ${shQuote(f)}; cat ${shQuote(f)}; printf '\\n</file>\\n'`);
    const retry = a.retry ? [`printf '\\n\\n'`, `cat ${shQuote(a.prompt)}`] : [];
    return `cd ~/bunny
{ cat ${shQuote(a.firstPrompt)}; ${[...files, ...retry].join("; ")}; } | ${claude} ${sink}`;
  }
  return `cd ~/bunny
sid=$(grep -m1 -o '"session_id":"[^"]*"' ${shQuote(a.transcript)} | cut -d'"' -f4)
[ -n "$sid" ] || { echo "no session id in ${a.transcript}" > ${shQuote(a.stderr)}; exit 1; }
${claude.replace("claude -p", 'claude -p --resume "$sid"')} < ${shQuote(a.prompt)} ${sink}`;
}

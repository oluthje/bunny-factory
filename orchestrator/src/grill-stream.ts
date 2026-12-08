// How a grill's reply reaches its Slack thread: the session's text, as it arrives, gives the calls
// to Slack's streaming methods (chat.startStream, chat.appendStream, chat.stopStream). Pure: no I/O,
// and the clock is passed in. grill-runtime.ts feeds it the session's events and makes the calls
// through slack.ts.
//
// Slack's limits shape it (docs.slack.dev/reference/methods/chat.startStream, read 2026-12-08):
// a streamed message holds 12,000 characters and lives 10 minutes, counted from its start whatever
// is appended, and chat.appendStream is rate-limited at about 100 calls a minute.

/** How long text is held before it's appended: about 85 calls a minute, under appendStream's limit. */
export const FLUSH_MS = 700;
/** The most characters one streamed message is given, under Slack's 12,000. */
export const MAX_STREAM_CHARS = 11_000;
/** How long one streamed message is appended to, under Slack's 10 minutes. */
export const MAX_STREAM_MS = 9 * 60_000;

export type StreamCall =
  /** chat.startStream: a new message in the thread, opening with `text`. */
  | { call: "start"; text: string }
  /** chat.appendStream: `text` added to the open message. */
  | { call: "append"; text: string }
  /** chat.stopStream: the open message is final. */
  | { call: "stop" };

export type StreamEvent =
  /** The session wrote `text`. */
  | { kind: "text"; text: string; now: number }
  /** Time passed with no text: the runtime sends one every FLUSH_MS while a reply is being written. */
  | { kind: "tick"; now: number }
  /** The reply is over. */
  | { kind: "end"; now: number };

export type StreamState = {
  /** The open message: when it started, how many characters it holds and when it last got some. Null with none open. */
  open: { startedAt: number; chars: number; flushedAt: number } | null;
  /** Text not yet sent to Slack. */
  held: string;
};

export const newStream = (): StreamState => ({ open: null, held: "" });

/**
 * The calls to make for one event, in order, and the state after them.
 * - The first text starts a message at once, so a reply shows as soon as the model writes.
 * - Later text is held and appended at most every FLUSH_MS.
 * - A message that is full or old is stopped, and the reply goes on in a new one.
 * - The end appends what's held and stops the message. A reply with no text makes no call.
 */
export function streamStep(state: StreamState, event: StreamEvent): { state: StreamState; calls: StreamCall[] } {
  let { open, held } = state;
  if (event.kind === "text") held += event.text;
  const { now } = event;
  const calls: StreamCall[] = [];
  const ending = event.kind === "end";

  if (open && held && now - open.startedAt >= MAX_STREAM_MS) {
    calls.push({ call: "stop" });
    open = null;
  }
  if (open && held && (ending || now - open.flushedAt >= FLUSH_MS)) {
    const fits = held.slice(0, MAX_STREAM_CHARS - open.chars);
    if (fits) calls.push({ call: "append", text: fits });
    held = held.slice(fits.length);
    open = { ...open, chars: open.chars + fits.length, flushedAt: now };
    if (held) {
      calls.push({ call: "stop" });
      open = null;
    }
  }
  // Slack refuses an empty message, so a reply that opens with blank lines waits for its first word.
  while (!open && held.trim()) {
    const fits = held.slice(0, MAX_STREAM_CHARS);
    calls.push({ call: "start", text: fits });
    held = held.slice(fits.length);
    open = { startedAt: now, chars: fits.length, flushedAt: now };
    if (held) {
      calls.push({ call: "stop" });
      open = null;
    }
  }
  if (ending) {
    if (open) calls.push({ call: "stop" });
    return { state: newStream(), calls };
  }
  return { state: { open, held }, calls };
}

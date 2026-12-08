// The pure half of the grill's agent server (server.mjs beside it, which does the I/O): what the
// Agent SDK's messages become on the wire to the orchestrator, and what the session is told about
// the stack with each of Oscar's messages. No I/O, and the clock is passed in. Plain JavaScript:
// the runner's Node runs it as it is. The orchestrator reads the wire in src/grill-session.ts,
// which has the events' TypeScript type; test/grill-server.test.ts covers this file.

/**
 * One line of the answer to POST /message.
 * @typedef {{ type: "text", text: string }
 *   | { type: "working", tool: string }
 *   | { type: "alive" }
 *   | { type: "session", sessionId: string }
 *   | { type: "end", ok: boolean, error?: string }} SessionEvent
 */

/**
 * Whether the Bunny stack is up on the runner.
 * @typedef {{ state: "booting", startedAt: number, estimateMs: number }
 *   | { state: "ready", bootMs: number }
 *   | { state: "failed", exitCode: number | null }} Stack
 */

/** @typedef {{ wrote: boolean, parted: boolean }} Turn */

/** @returns {Turn} */
export const newTurn = () => ({ wrote: false, parted: false });

/**
 * The wire events for one message from the Agent SDK's `query()`, and the turn's state after it.
 * Only the main session's text goes out: no thinking, and nothing a sub-agent wrote. Text after a
 * tool call starts a new paragraph, since the model's blocks arrive with nothing between them.
 * @param {Turn} state
 * @param {any} message an SDKMessage
 * @returns {{ state: Turn, events: SessionEvent[] }}
 */
export function turnStep(state, message) {
  if (message.type === "system" && message.subtype === "init") return { state, events: [{ type: "session", sessionId: message.session_id }] };
  if (message.type === "result") {
    if (!message.is_error) return { state: newTurn(), events: [{ type: "end", ok: true }] };
    const error = message.errors?.join("; ") || message.result || message.subtype;
    return { state: newTurn(), events: [{ type: "end", ok: false, error }] };
  }
  if (message.type !== "stream_event" || message.parent_tool_use_id) return { state, events: [] };
  const { event } = message;
  if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
    return { state: { ...state, parted: state.wrote }, events: [{ type: "working", tool: event.content_block.name }] };
  }
  if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
    const text = (state.parted ? "\n\n" : "") + event.delta.text;
    return { state: { wrote: true, parted: false }, events: [{ type: "text", text }] };
  }
  return { state, events: [] };
}

/**
 * Oscar's message as the session gets it: as it is once the stack is up, and with a note from the
 * runner while it boots or after it failed, so a question that needs the running app gets a
 * "stack booting, ~N min" answer instead of a failed tool call.
 * @param {string} text
 * @param {Stack} stack
 * @param {number} now in ms
 */
export function withStackNote(text, stack, now) {
  if (stack.state === "ready") return text;
  const note =
    stack.state === "booting"
      ? `The Bunny stack on this runner is still booting. If this message needs the running app, say "stack booting, ~${minutesLeft(stack, now)} min" and answer what you can from the code; otherwise answer as usual and don't mention it.`
      : `The Bunny stack on this runner failed to start (\`bunny-stack up\` exited ${stack.exitCode ?? "without a code"}; its log is ~/grill/stack-up.log). If this message needs the running app, say so, and try \`bunny-stack up\` yourself.`;
  return `<runner-note>${note}</runner-note>\n\n${text}`;
}

/** @param {Extract<Stack, { state: "booting" }>} stack @param {number} now */
function minutesLeft(stack, now) {
  return Math.max(1, Math.ceil((stack.estimateMs - (now - stack.startedAt)) / 60_000));
}

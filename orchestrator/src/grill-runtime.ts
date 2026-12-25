// A grill's runtime, done: the runner and the session on it, and the I/O around them. It opens a
// grill's thread (`openThread`), starts, stops and deletes its runner (`startRunner`, `stopRunner`,
// `deleteRunner`), takes a message to the session on the runner and streams the reply back,
// followed by a link to each visual round the session wrote in the turn and by the buttons when the
// session says the grill is settled (`forward`, with grill-round-host.ts and grill-decision.ts), and stops the runners of idle grills (`sweepGrills`, on a timer in sweeps/index.ts).
// Each of those is one action of a grill's lifecycle: grill-lifecycle.ts decides which to take, and
// grill-queue.ts calls them, one piece of a grill's work at a time (`inTurn`). Its other
// neighbours: sandbox.ts is Daytona, grill-session.ts the wire to the agent server, slack.ts Slack,
// grill-stream.ts how a reply streams, and db/ the grills and grill_starts tables.
//
// A grill's state is in SQLite and moved with `moveGrill`, which only one mover wins, and the
// connection to a runner is re-read from Daytona by whichever process needs it.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Sandbox } from "@daytonaio/sdk";
import { config } from "./config.ts";
import { getGrill, lastGrillStart, moveGrill, openGrillInThread, openGrills, PROCESS_STARTED_AT, recordGrillStart, recordStackSeconds, touchGrill, updateGrill, type GrillRow } from "./db/index.ts";
import { hostRounds } from "./grill-round-host.ts";
import { DECISION_TEXT, decisionBlocks } from "./grill-decision.ts";
import { ARCHIVE_MINUTES, BACK, coldStart, GRILL_PORT, GRILL_SKILLS, grillRunnerName, grillSystemPrompt, openingMessage, statusFor } from "./grill.ts";
import { grillStep, idleGrills, leftBehind } from "./grill-lifecycle.ts";
import { health, sendMessage, type Connection, type Health } from "./grill-session.ts";
import { FLUSH_MS, newStream, streamStep, type StreamEvent } from "./grill-stream.ts";
import { describedTicket } from "./linear.ts";
import { BUNNY_CLAUDE_MD, RUNNER_FILES_DIR, SETTINGS_FILE, SKILLS_DIR } from "./prompt.ts";
import { HOME } from "./runner-paths.ts";
import { createGrillSandbox, deleteSandbox, getSandbox, previewLink, sh, startBackground, startGrillSandbox, stopGrillSandbox, upload } from "./sandbox.ts";
import { appendStream, postBlocks, postMarkdown, postMessage, setStatus, startStream, startThread, stopStream, type Thread } from "./slack.ts";

/** The grill's folder on the runner: the agent server, its logs, the session's id. */
const GRILL_DIR = `${HOME}/grill`;
const SERVER_DIR = `${GRILL_DIR}/server`;
const SERVER_FILES = ["package.json", "package-lock.json", "server.mjs", "turn.mjs"];
/** How long the agent server may take to answer after its process starts. */
const SERVER_READY_SECONDS = 120;
/** How long a message waits for a start under way before starting the runner itself. A start left by an orchestrator that is gone isn't waited for (`leftBehind`). */
const WAIT_FOR_START_SECONDS = 10 * 60;

const tar = promisify(execFile);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The grill's thread. Only a grill that was never promoted has none. */
function threadOf(grill: GrillRow): Thread {
  if (grill.channel === null || grill.threadTs === null) throw new Error(`${grill.ticketIdentifier}'s grill has no thread yet`);
  return { channel: grill.channel, threadTs: grill.threadTs };
}

/** Posts in the grill's thread (Slack's mrkdwn). A grill with no thread yet has nobody to tell. */
export async function post(grill: GrillRow, text: string): Promise<void> {
  if (grill.channel === null || grill.threadTs === null) return;
  await postMessage({ ...threadOf(grill), text });
}

/** Posts the Approve, Reject and Keep grilling buttons in the grill's thread, as a message of their own. */
export async function offer(grill: GrillRow): Promise<void> {
  await postBlocks(threadOf(grill), DECISION_TEXT, decisionBlocks(grill.id));
}

/** Each warm grill's connection, as this process last read it. Another process's start isn't in here. */
const connections = new Map<string, Connection>();
/** The grills whose session is writing a reply now: never stopped as idle. */
const busy = new Set<string>();
/** The end of each grill's line of work in this process. */
const turns = new Map<string, Promise<unknown>>();

/** Runs `work` after everything already lined up for the grill: its messages, and its stop. */
export function inTurn<T>(grillId: string, work: () => Promise<T>): Promise<T> {
  const next = (turns.get(grillId) ?? Promise.resolve()).then(work, work);
  turns.set(grillId, next.catch(() => {}));
  return next;
}

/** The id of the open grill held in a Slack thread, for slack-inbound.ts. */
export const grillOf = (channel: string, threadTs: string): string | null => openGrillInThread(channel, threadTs)?.id ?? null;

/**
 * Opens the grill's thread in Oscar's DM with the bot, with the ticket's report card. A grill that
 * has its thread, because it was skipped earlier, is told there that it's up again.
 */
export async function openThread(grill: GrillRow): Promise<void> {
  if (grill.channel !== null && grill.threadTs !== null) return post(grill, BACK);
  if (!config.slackOscarUserId) throw new Error("SLACK_OSCAR_USER_ID is not set: there's nobody to open the thread with");
  const ticket = await describedTicket(grill.ticketIdentifier);
  if (!ticket) throw new Error(`There's no ticket ${grill.ticketIdentifier}`);
  const thread = await startThread(config.slackOscarUserId, openingMessage(ticket));
  updateGrill(grill.id, { channel: thread.channel, threadTs: thread.threadTs });
}

/** Starts the grill's runner and its agent server. The caller has moved the grill to `starting`, or is approving it. */
export async function startRunner(grill: GrillRow): Promise<void> {
  await wake(grill);
}

/** Stops the grill's runner: its disk and the conversation are kept. */
export async function stopRunner(grill: GrillRow): Promise<void> {
  connections.delete(grill.id);
  if (grill.sandboxId) await stopGrillSandbox(grill.sandboxId);
}

/** Deletes the grill's runner, when it has one: the grill has ended. */
export async function deleteRunner(grill: GrillRow): Promise<void> {
  connections.delete(grill.id);
  if (grill.sandboxId) await deleteSandbox(grill.sandboxId);
}

/**
 * Takes a message to the grill's session and streams the reply into the thread. The words are
 * Oscar's, or the factory's own, such as a step of the approve sequence. A runner that isn't up is
 * started first, or waited for when a start is under way. When the session says in its reply that
 * the grill is settled, the buttons follow it. Gives whether the turn ended as it should; never
 * rejects: what goes wrong is said in the thread. Call it in the grill's turn.
 */
export async function forward(grillId: string, text: string): Promise<boolean> {
  const grill = getGrill(grillId);
  if (!grill) return false;
  const thread = threadOf(grill);
  busy.add(grill.id);
  try {
    void setStatus(thread, statusFor(null));
    let connection = await connected(grill);
    void setStatus(thread, statusFor(null));
    const progress: Progress = { received: false, rounds: [], settled: false };
    try {
      try {
        await relay(connection, thread, text, progress);
      } catch (err) {
        // Nothing came back: the runner stopped under a `warm` grill, or the token is an earlier
        // start's. Start it if it needs starting, and send the message once more.
        if (progress.received) throw err;
        connection = await revived(grill);
        await relay(connection, thread, text, progress);
      }
    } finally {
      // After the reply: each visual round the session wrote in this turn, as a link.
      await hostRounds(grill, progress.rounds, connection.token);
    }
    // Not under the approve sequence: Oscar has decided, and its steps are the factory's.
    if (progress.settled && getGrill(grill.id)?.state !== "approving") await offer(grill);
    return true;
  } catch (err) {
    console.warn(`grill ${grill.ticketIdentifier}: ${(err as Error).message}`);
    await post(grill, `:warning: That didn't reach me: ${(err as Error).message}`).catch(() => {});
    return false;
  } finally {
    busy.delete(grill.id);
    touchGrill(grill.id);
  }
}

/**
 * Stops the runner of every grill that has been idle long enough, and records when a start's stack
 * became ready. Gives what it did, or null when that's nothing.
 */
export async function sweepGrills(): Promise<{ stopped: string[]; stackReady: string[] } | null> {
  const stopped: string[] = [];
  const stackReady: string[] = [];
  for (const idle of idleGrills(openGrills(), new Date(), busy)) {
    await inTurn(idle.id, async () => {
      // Again, now that it's this grill's turn: a message may have come first.
      const [grill] = idleGrills(openGrills().filter((g) => g.id === idle.id), new Date(), busy);
      if (!grill) return;
      const step = grillStep(grill.state, { kind: "idle timeout" });
      if (step.actions.some((a) => a.do === "stop-runner")) await stopRunner(grill);
      if (moveGrill(grill.id, grill.state, step.state)) stopped.push(grill.ticketIdentifier);
    });
  }
  for (const grill of openGrills().filter((g) => g.state === "warm")) {
    const start = lastGrillStart(grill.id);
    if (!start || start.stackSeconds !== null) continue;
    const connection = await connectionTo(grill).catch(() => null);
    const stack = connection && (await health(connection))?.stack;
    if (stack?.state !== "ready") continue;
    const stackSeconds = coldStart.stackSeconds({ readySeconds: start.readySeconds, uptimeMs: start.uptimeMs, bootMs: stack.bootMs });
    recordStackSeconds(start.id, stackSeconds);
    console.log(`grill ${grill.ticketIdentifier}: stack ready ${stackSeconds} s after the runner's ${start.kind}`);
    stackReady.push(grill.ticketIdentifier);
  }
  return stopped.length || stackReady.length ? { stopped, stackReady } : null;
}

/** The connection to a warm grill's server: this process's own, or read from Daytona when another process started the runner. */
async function connectionTo(grill: GrillRow): Promise<Connection> {
  const known = connections.get(grill.id);
  if (known) return known;
  if (!grill.sandboxId) throw new Error("the grill has no runner yet");
  const connection = await previewLink(await getSandbox(grill.sandboxId), GRILL_PORT);
  connections.set(grill.id, connection);
  return connection;
}

/**
 * The connection to a grill's server, whatever state its runner is in: a warm one's as it is, a
 * stopped one's by starting it, one being started by waiting for whoever starts it. A grill being
 * approved doesn't say where its runner is, so that one is asked.
 */
async function connected(grill: GrillRow): Promise<Connection> {
  if (grill.state === "warm") return connectionTo(grill);
  if (grill.state === "approving") {
    const up = await connectionTo(grill).catch(() => null);
    if (up && (await health(up))) return up;
    return wake(grill);
  }
  return started(grill);
}

/** The connection to a grill that isn't warm, once it is: by starting its runner, or by waiting for the process that is. */
async function started(grill: GrillRow): Promise<Connection> {
  if (moveGrill(grill.id, "stopped", "starting")) return wake(getGrill(grill.id)!);
  // Being started by an orchestrator that is gone: nobody to wait for, so this one starts it.
  const left = getGrill(grill.id);
  if (left && left.state === "starting" && leftBehind(left, PROCESS_STARTED_AT)) {
    updateGrill(left.id, { state: "starting" });
    return wake(getGrill(left.id)!);
  }
  for (const deadline = Date.now() + WAIT_FOR_START_SECONDS * 1000; Date.now() < deadline; await sleep(1000)) {
    const now = getGrill(grill.id);
    if (!now || now.state === "done" || now.state === "rejected" || now.state === "queued") throw new Error("the grill isn't active any more");
    if (now.state === "warm") return connectionTo(now);
    if (now.state === "stopped" && moveGrill(now.id, "stopped", "starting")) return wake(getGrill(now.id)!);
  }
  // The process that was starting it is gone.
  updateGrill(grill.id, { state: "starting" });
  return wake(getGrill(grill.id)!);
}

/** The connection to a grill that was warm but didn't answer: re-read, and its runner started if it had stopped. */
async function revived(grill: GrillRow): Promise<Connection> {
  connections.delete(grill.id);
  const fresh = await connectionTo(grill).catch(() => null);
  if (fresh && (await health(fresh))) return fresh;
  connections.delete(grill.id);
  if (getGrill(grill.id)?.state === "approving" || moveGrill(grill.id, "warm", "starting")) return wake(getGrill(grill.id)!);
  return started(getGrill(grill.id)!);
}

/**
 * Starts a grill's runner, creating it the first time, and its agent server; records what the
 * start took; and gives the connection. The caller has moved the grill to `starting`, or is
 * approving it. The start's end is the lifecycle's `runner started` or `runner exited`: a
 * `starting` grill becomes `warm`, or on failure `stopped`, and the next message tries again.
 */
async function wake(grill: GrillRow): Promise<Connection> {
  const requestedAt = Date.now();
  try {
    const kind = grill.sandboxId === null ? "create" : "start";
    const sb =
      grill.sandboxId === null
        ? await createGrillSandbox({
            name: grillRunnerName(grill.ticketIdentifier, grill.id),
            grillId: grill.id,
            archiveMinutes: ARCHIVE_MINUTES,
            secrets: config.grillLinearSecret ? { LINEAR_API_KEY: config.grillLinearSecret } : {},
          })
        : await startGrillSandbox(grill.sandboxId);
    if (grill.sandboxId === null) updateGrill(grill.id, { sandboxId: sb.id });
    const runnerAt = Date.now();

    // The preview token is this start's own: read after the start, never kept from an earlier one.
    const connection = await previewLink(sb, GRILL_PORT);
    let first = await health(connection);
    if (!first) await setUp(sb, grill);
    const setUpAt = Date.now();
    if (!first) {
      await startBackground(sb, `grill-server-${requestedAt}`, `cd ${SERVER_DIR} && exec node server.mjs >> ${GRILL_DIR}/server.log 2>&1`);
      first = await answering(connection);
    }

    const took = coldStart({ requestedAt, runnerAt, setUpAt, serverAt: Date.now() });
    recordGrillStart({ grillId: grill.id, kind, snapshot: config.snapshot(), startedAt: new Date(requestedAt).toISOString(), uptimeMs: first.uptimeMs, ...took });
    console.log(`grill ${grill.ticketIdentifier}: runner ${kind} to server ready ${took.readySeconds} s (runner ${took.runnerSeconds}, set-up ${took.setUpSeconds}, server ${took.serverSeconds})`);
    connections.set(grill.id, connection);
    runnerEvent(grill.id, "runner started");
    touchGrill(grill.id);
    return connection;
  } catch (err) {
    runnerEvent(grill.id, "runner exited");
    throw err;
  }
}

/** Moves the grill as the lifecycle says for what its runner just did. */
function runnerEvent(grillId: string, kind: "runner started" | "runner exited"): void {
  const now = getGrill(grillId);
  if (now) moveGrill(now.id, now.state, grillStep(now.state, { kind }).state);
}

/**
 * Puts the agent server on a runner that doesn't have it yet: the server and its packages, Claude
 * Code's settings and ~/bunny's CLAUDE.md (the ones every run gets), the skills, and the session's system prompt with the
 * ticket. A no-op on a runner that has them, so a start cut off half-way is finished by the next.
 */
async function setUp(sb: Sandbox, grill: GrillRow): Promise<void> {
  if ((await sh(sb, `test -d ${SERVER_DIR}/node_modules && test -f ${GRILL_DIR}/system-prompt.md && echo yes || echo no`)).trim() === "yes") return;
  const ticket = await describedTicket(grill.ticketIdentifier);
  if (!ticket) throw new Error(`There's no ticket ${grill.ticketIdentifier} any more`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "grill-"));
  try {
    await tar("tar", ["czf", path.join(tmp, "server.tgz"), "-C", path.join(RUNNER_FILES_DIR, "grill-server"), ...SERVER_FILES]);
    await tar("tar", ["czf", path.join(tmp, "skills.tgz"), "-C", SKILLS_DIR, ...GRILL_SKILLS]);
    await upload(sb, path.join(tmp, "server.tgz"), `${GRILL_DIR}/server.tgz`);
    await upload(sb, path.join(tmp, "skills.tgz"), `${GRILL_DIR}/skills.tgz`);
    await upload(sb, SETTINGS_FILE, `${HOME}/.claude/settings.json`);
    await upload(sb, BUNNY_CLAUDE_MD, `${HOME}/bunny/CLAUDE.md`);
    await sh(
      sb,
      `set -euo pipefail
       mkdir -p ${SERVER_DIR} ~/.claude/skills
       tar xzf ${GRILL_DIR}/server.tgz -C ${SERVER_DIR}
       tar xzf ${GRILL_DIR}/skills.tgz -C ~/.claude/skills
       cd ${SERVER_DIR} && npm ci --omit=dev --no-audit --no-fund --loglevel=error`,
      600,
    );
    // Last: its presence is what says the set-up finished.
    await upload(sb, Buffer.from(grillSystemPrompt({ ticket, linear: config.grillLinearSecret !== null })), `${GRILL_DIR}/system-prompt.md`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The server's first healthy answer, polled for; throws when it doesn't come in SERVER_READY_SECONDS. */
async function answering(connection: Connection): Promise<Health> {
  for (const deadline = Date.now() + SERVER_READY_SECONDS * 1000; Date.now() < deadline; await sleep(250)) {
    const answer = await health(connection);
    if (answer) return answer;
  }
  throw new Error(`the agent server didn't answer within ${SERVER_READY_SECONDS} s of starting (its log is ${GRILL_DIR}/server.log on the runner)`);
}

/** What a turn has given so far: whether anything came back, the visual rounds the session reported, and whether it said the grill is settled. */
type Progress = { received: boolean; rounds: number[]; settled: boolean };

/**
 * Sends one message to the session and streams its reply into the thread, as grill-stream.ts
 * decides. Throws when the server can't be reached or breaks off; `progress.received` then says
 * whether anything had come back. The visual rounds the session reported go in `progress.rounds`.
 * Slack failing doesn't throw: a reply that can't be streamed is posted whole at the end.
 */
async function relay(connection: Connection, thread: Thread, text: string, progress: Progress): Promise<void> {
  let stream = newStream();
  let ts: string | null = null;
  let wrote = false;
  /** The turn ended as it should. */
  let ended = false;
  /** Text Slack wouldn't stream, kept to post as an ordinary message at the end; null while streaming works. */
  const unstreamed: { text: string | null } = { text: null };
  let status = statusFor(null);
  let line: Promise<void> = Promise.resolve();

  const apply = (event: StreamEvent) =>
    (line = line.then(async () => {
      if (unstreamed.text !== null) {
        if (event.kind === "text") unstreamed.text += event.text;
        return;
      }
      const step = streamStep(stream, event);
      stream = step.state;
      for (const [i, call] of step.calls.entries()) {
        try {
          if (call.call === "start") ts = (await startStream(thread, call.text)).ts;
          else if (call.call === "append") await appendStream(thread.channel, ts!, call.text);
          else {
            await stopStream(thread.channel, ts!);
            ts = null;
          }
          wrote = true;
        } catch (err) {
          console.warn(`Couldn't stream a grill's reply, posting it whole instead: ${(err as Error).message}`);
          if (ts) await stopStream(thread.channel, ts).catch(() => {});
          ts = null;
          unstreamed.text = step.calls.slice(i).flatMap((c) => (c.call === "stop" ? [] : [c.text])).join("") + stream.held;
          return;
        }
      }
    }));

  const ticker = setInterval(() => void apply({ kind: "tick", now: Date.now() }), FLUSH_MS);
  try {
    for await (const event of sendMessage(connection, text)) {
      progress.received = true;
      if (event.type === "text") await apply({ kind: "text", text: event.text, now: Date.now() });
      else if (event.type === "working") void setStatus(thread, (status = statusFor(event.tool)));
      // Slack drops a status after two minutes: a long quiet spell keeps it.
      else if (event.type === "alive") void (ts === null && setStatus(thread, status));
      else if (event.type === "round") progress.rounds.push(event.round);
      else if (event.type === "settled") progress.settled = true;
      else if (!event.ok) throw new Error(event.error ?? "the turn failed");
      else ended = true;
    }
  } finally {
    clearInterval(ticker);
    await apply({ kind: "end", now: Date.now() });
    const whole = unstreamed.text?.trim() ? unstreamed.text : ended && !wrote ? "_(no reply)_" : null;
    if (whole) await postMarkdown(thread, whole).catch((err) => console.warn(`Couldn't post a grill's reply: ${(err as Error).message}`));
  }
}

// The grill's agent server, on the runner: one long-lived Claude Agent SDK session with streaming
// input, behind a small HTTP server the orchestrator reaches through Daytona's preview URL
// (src/grill-session.ts). It comes up first and boots the Bunny stack behind itself, so the session
// answers code questions while the stack boots, and knows when it's ready.
//
//   GET  /health   { ok, uptimeMs, stack, sessionId, busy }
//   POST /message  { text } → one JSON event per line (turn.mjs: text, working, alive, round, settled, end)
//
// A visual round's questionnaire is a file the session writes, ~/grill/rounds/round-<n>.html. The
// server reports each new or rewritten one as a `round` event just before the turn's `end`, and
// the orchestrator copies the file off the runner and hosts it (src/grill-round-host.ts).
//
// The session says the grill is settled by writing ~/grill/settled. The server reports it as a
// `settled` event just before the turn's `end` and removes the file, and the orchestrator posts the
// Approve, Reject and Keep grilling buttons in the thread (src/grill-decision.ts).
//
// The session's transcript is on the runner's disk (~/.claude/projects) and its id in
// ~/grill/session-id, so a server started after the runner was stopped resumes the same session.
// The SDK is checked against its 0.3.337 types (query, getSessionInfo, Options, SDKUserMessage).
// turn.mjs has the pure half. Plain JavaScript: the runner's Node (20) runs it as it is.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { getSessionInfo, query } from "@anthropic-ai/claude-agent-sdk";
import { newTurn, roundsToReport, turnStep, withStackNote } from "./turn.mjs";

const DIR = process.env.GRILL_DIR ?? path.join(os.homedir(), "grill");
const PORT = Number(process.env.GRILL_PORT ?? 8787);
const SESSION_FILE = path.join(DIR, "session-id");
const BOOT_FILE = path.join(DIR, "stack-boot.json");
/** Where the session writes each visual round's questionnaire, and which of them were reported. */
const ROUNDS_DIR = path.join(DIR, "rounds");
const ROUNDS_REPORTED_FILE = path.join(DIR, "rounds-reported.json");
/** What the session writes to say the grill is settled; removed once reported. */
const SETTLED_FILE = path.join(DIR, "settled");
/**
 * How long the stack is said to need before this runner has booted it once. A placeholder until the
 * cold start is measured (docs/services.md, "Grills"); after the first boot the runner's own last
 * boot time is used.
 */
const DEFAULT_BOOT_MS = Number(process.env.GRILL_STACK_BOOT_ESTIMATE_MS ?? 180_000);
/** A line this often while a turn is quiet, so no proxy on the way drops the connection as idle. */
const ALIVE_MS = 10_000;

const startedAt = Date.now();
const log = (...args) => console.log(new Date().toISOString(), ...args);
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "");

// ── The stack ────────────────────────────────────────────────────────────────────────────────

const lastBootMs = () => {
  try {
    return Number(JSON.parse(read(BOOT_FILE)).bootMs) || null;
  } catch {
    return null;
  }
};

/** @type {import("./turn.mjs").Stack} */
let stack = { state: "booting", startedAt, estimateMs: lastBootMs() ?? DEFAULT_BOOT_MS };

/** `bunny-stack up` in the background: catch-up (gems, npm, migrations), then the services. Safe to repeat. */
function bootStack() {
  const out = fs.openSync(path.join(DIR, "stack-up.log"), "a");
  const child = spawn("bunny-stack", ["up"], { stdio: ["ignore", out, out] });
  const failed = (exitCode) => {
    stack = { state: "failed", exitCode };
    log(`stack failed to start (exit ${exitCode})`);
  };
  child.on("error", () => failed(null));
  child.on("exit", (code) => {
    if (code !== 0) return failed(code);
    const bootMs = Date.now() - startedAt;
    stack = { state: "ready", bootMs };
    fs.writeFileSync(BOOT_FILE, JSON.stringify({ bootMs, at: new Date().toISOString() }));
    log(`stack ready ${Math.round(bootMs / 1000)} s after the server started`);
  });
}

// ── The session ──────────────────────────────────────────────────────────────────────────────

/** The session's id: chosen here on the runner's first start, and kept on its disk for every later one. */
let sessionId = read(SESSION_FILE) || null;
let turn = newTurn();
/** Where the turn in progress sends its events; null between turns. */
let listener = null;
/** The running `query()`, or null before it starts and after it died. */
let session = null;

/**
 * Starts the Claude Code process and gives the way to send it messages. It resumes the session
 * when its transcript is on disk, and starts it under the same id when not.
 */
async function startSession() {
  const resume = sessionId !== null && (await getSessionInfo(sessionId).catch(() => undefined)) !== undefined;
  if (!resume) fs.writeFileSync(SESSION_FILE, (sessionId = randomUUID()));

  const queue = [];
  let wake = null;
  let closed = false;
  async function* input() {
    for (;;) {
      while (queue.length) yield queue.shift();
      if (closed) return;
      await new Promise((resolve) => (wake = resolve));
    }
  }
  const messages = query({
    prompt: input(),
    options: {
      cwd: path.join(os.homedir(), "bunny"),
      ...(resume ? { resume: sessionId } : { sessionId }),
      includePartialMessages: true,
      // As a run's `claude -p --dangerously-skip-permissions`: nobody is there to answer a prompt.
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      systemPrompt: { type: "preset", preset: "claude_code", append: read(path.join(DIR, "system-prompt.md")) },
      // ~/.claude/settings.json is the one every run gets, so the model is the runs' model.
      settingSources: ["user", "project"],
      // An hour, so a pause of a few minutes in the conversation doesn't re-bill the transcript.
      settings: { promptCacheTtl: "1h" },
      stderr: (data) => fs.appendFileSync(path.join(DIR, "claude.stderr"), data),
    },
  });
  const self = {
    send(text) {
      // `later`: a message is its own turn, never folded into the one in progress.
      queue.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, priority: "later" });
      wake?.();
    },
    async close() {
      closed = true;
      wake?.();
      await messages.interrupt().catch(() => {});
      messages.close();
    },
  };
  const died = (why) => {
    if (session === self) session = null;
    log(`session died: ${why}`);
    turn = newTurn();
    listener?.({ type: "end", ok: false, error: why });
  };
  (async () => {
    try {
      for await (const message of messages) {
        const step = turnStep(turn, message);
        turn = step.state;
        for (const event of step.events) if (event.type !== "session") listener?.(event);
      }
      died("the session ended");
    } catch (err) {
      died(err?.message ?? String(err));
    }
  })();
  log(`session ${sessionId} ${resume ? "resumed" : "started"}`);
  return self;
}

// ── Visual rounds ────────────────────────────────────────────────────────────────────────────

/** The rounds written or rewritten since the last report, as wire events; they count as reported from here on. */
function newRounds() {
  try {
    const files = fs.readdirSync(ROUNDS_DIR).map((name) => {
      const { mtimeMs, size } = fs.statSync(path.join(ROUNDS_DIR, name));
      return { name, mtimeMs, size };
    });
    let reported = {};
    try {
      reported = JSON.parse(read(ROUNDS_REPORTED_FILE) || "{}");
    } catch {}
    const found = roundsToReport(files, reported);
    if (found.rounds.length) fs.writeFileSync(ROUNDS_REPORTED_FILE, JSON.stringify(found.reported));
    return found.rounds.map((round) => ({ type: "round", round }));
  } catch (err) {
    log(`couldn't look for rounds: ${err?.message ?? err}`);
    return [];
  }
}

/** The session's word that the grill is settled, as a wire event, if it gave it since the last report. */
function newlySettled() {
  try {
    if (!fs.existsSync(SETTLED_FILE)) return [];
    fs.rmSync(SETTLED_FILE);
    return [{ type: "settled" }];
  } catch (err) {
    log(`couldn't look for ${SETTLED_FILE}: ${err?.message ?? err}`);
    return [];
  }
}

// ── HTTP ─────────────────────────────────────────────────────────────────────────────────────

/** Turns run one at a time: a message sent while the session works waits for the turn before it. */
let turns = Promise.resolve();

function onMessage(text, res) {
  turns = turns.then(
    () =>
      new Promise((done) => {
        res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache", "x-accel-buffering": "no" });
        const write = (event) => {
          if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
        };
        const alive = setInterval(() => write({ type: "alive" }), ALIVE_MS);
        listener = (event) => {
          // A round is reported at the turn's end, when its file is whole.
          if (event.type === "end") for (const found of [...newRounds(), ...(event.ok ? newlySettled() : [])]) write(found);
          write(event);
          if (event.type !== "end") return;
          clearInterval(alive);
          listener = null;
          res.end();
          done();
        };
        (async () => {
          session ??= await startSession();
          session.send(withStackNote(text, stack, Date.now()));
        })().catch((err) => listener?.({ type: "end", ok: false, error: err?.message ?? String(err) }));
      }),
  );
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "GET" && pathname === "/health") {
    const body = { ok: true, uptimeMs: Date.now() - startedAt, stack, sessionId, busy: listener !== null };
    return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  }
  if (req.method === "POST" && pathname === "/message") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let text;
    try {
      text = JSON.parse(Buffer.concat(chunks).toString("utf8")).text;
    } catch {}
    if (typeof text !== "string" || !text.trim()) return res.writeHead(400).end("POST /message wants { text }\n");
    return onMessage(text, res);
  }
  res.writeHead(404).end();
});

fs.mkdirSync(ROUNDS_DIR, { recursive: true });
server.listen(PORT, "0.0.0.0", () => {
  log(`grill server on :${PORT}, ${Date.now() - startedAt} ms after it started`);
  bootStack();
  // Now, not at the first message: Claude Code's start-up is then behind the server's, not in front of the first reply.
  turns = turns.then(async () => void (session ??= await startSession())).catch((err) => log(`session didn't start: ${err?.message ?? err}`));
});

// Daytona stops the runner with a short grace: leave the session at a turn's edge if there's time.
process.once("SIGTERM", async () => {
  await session?.close().catch(() => {});
  process.exit(0);
});

// Daytona: one ephemeral sandbox per run, created from the warm snapshot. The sandbox holds no
// GitHub or Linear credential; the Claude token reaches it only as a Daytona Secret placeholder.
// A grill's sandbox (the `grill` functions below) is from the same snapshot but isn't ephemeral:
// it is stopped and started again, and lives until its grill ends.
import { Daytona, type Sandbox } from "@daytonaio/sdk";
import { config } from "./config.ts";
import { asDaytona } from "./logic.ts";

let client: Daytona | undefined;
const daytona = () => (client ??= new Daytona({ apiKey: config.daytonaApiKey() }));

/**
 * Creates the run's sandbox. The run deletes it however it ends; `lifetimeMinutes`, longer than the
 * run can last, is the backstop for a run the orchestrator has lost: Daytona destroys the sandbox
 * that long after creating it, whatever its state. Auto-stop stays off: background processes such
 * as Claude don't count as activity, so it could stop a busy run.
 */
export async function createSandbox(name: string, runId: string, lifetimeMinutes: number): Promise<string> {
  const sb = await daytona().create(
    {
      snapshot: config.snapshot(),
      name,
      autoStopInterval: 0,
      ttlMinutes: lifetimeMinutes,
      labels: { purpose: "factory", owner: "oscar", run: runId },
      secrets: { CLAUDE_CODE_OAUTH_TOKEN: config.claudeSecret },
    },
    { timeout: 300 },
  );
  return sb.id;
}

/**
 * The run's sandbox, started: the one a cut-off attempt left behind if there is one, else a new one.
 * A sandbox that doesn't start in 5 minutes is deleted before the error is thrown. It is usually stuck
 * on one Daytona machine (each machine copies a new snapshot's image the first time it uses it, and
 * one can hang there), so the step's retry creates a new sandbox, most likely on another machine,
 * instead of waiting on the stuck one again.
 */
export async function startSandbox(name: string, runId: string, lifetimeMinutes: number): Promise<string> {
  const existing = await getSandbox(name).catch(() => null);
  try {
    if (existing) {
      await existing.waitUntilStarted(300);
      return existing.id;
    }
    return await createSandbox(name, runId, lifetimeMinutes);
  } catch (err) {
    const stuck = existing ?? (await getSandbox(name).catch(() => null));
    if (stuck) await deleteSandbox(stuck.id).catch(() => {});
    throw err;
  }
}

export async function getSandbox(id: string): Promise<Sandbox> {
  return daytona().get(id);
}

/** Every factory sandbox, with the run or the grill it was made for. Includes another orchestrator's, if one shares the account. */
export async function listFactorySandboxes(): Promise<{ id: string; name: string; runId: string | undefined; grillId: string | undefined }[]> {
  const found: { id: string; name: string; runId: string | undefined; grillId: string | undefined }[] = [];
  for await (const sb of daytona().list({ labels: { purpose: "factory", owner: "oscar" } })) {
    found.push({ id: sb.id, name: sb.name, runId: sb.labels?.run, grillId: sb.labels?.grill });
  }
  return found;
}

/** Deletes the sandbox; a sandbox that is already gone counts as deleted. */
export async function deleteSandbox(id: string): Promise<void> {
  let sb: Sandbox;
  try {
    sb = await daytona().get(id);
  } catch {
    return;
  }
  await sb.delete(120);
}

/**
 * Creates a grill's sandbox, started. Unlike a run's it has no TTL: a grill waits on Oscar for as
 * long as he takes. Auto-stop stays off for the same reason as a run's (the agent server is a
 * background process), so the orchestrator stops it when the grill is idle; Daytona archives it
 * `archiveMinutes` after that, which frees its disk quota. `secrets` are Daytona Secrets by
 * environment variable, on top of the Claude token.
 */
export async function createGrillSandbox({ name, grillId, archiveMinutes, secrets }: { name: string; grillId: string; archiveMinutes: number; secrets: Record<string, string> }): Promise<Sandbox> {
  return daytona().create(
    {
      snapshot: config.snapshot(),
      name,
      autoStopInterval: 0,
      autoArchiveInterval: archiveMinutes,
      labels: { purpose: "factory", owner: "oscar", grill: grillId },
      secrets: { CLAUDE_CODE_OAUTH_TOKEN: config.claudeSecret, ...secrets },
    },
    { timeout: 300 },
  );
}

/** Starts a grill's stopped (or archived) sandbox, and gives it once it's started. Safe on one already started. */
export async function startGrillSandbox(id: string): Promise<Sandbox> {
  const sb = await daytona().get(id);
  if (sb.state !== "started") await sb.start(600);
  return sb;
}

/** Stops a grill's sandbox: its disk is kept, its processes aren't. A sandbox already stopped or gone counts as stopped. */
export async function stopGrillSandbox(id: string): Promise<void> {
  const sb = await daytona().get(id).catch(() => null);
  if (sb && sb.state === "started") await sb.stop(120);
}

/**
 * The preview URL of a port on the sandbox, and the token a request to it carries in
 * `X-Daytona-Preview-Token`. The token changes with every start of the sandbox: read it again
 * after each one.
 */
export async function previewLink(sb: Sandbox, port: number): Promise<{ url: string; token: string }> {
  const { url, token } = await sb.getPreviewLink(port);
  return { url, token };
}

/** Runs a command as the daytona user and fails on a non-zero exit. */
export async function sh(sb: Sandbox, cmd: string, timeoutSec = 300): Promise<string> {
  const res = await sb.process.executeCommand(asDaytona(cmd), undefined, undefined, timeoutSec);
  if (res.exitCode !== 0) {
    throw new Error(`sandbox command failed (exit ${res.exitCode}): ${cmd}\n${res.result.slice(-4000)}`);
  }
  return res.result;
}

/** Uploads a file and hands it to the daytona user (uploads land as root). */
export async function upload(sb: Sandbox, local: string | Buffer, remote: string): Promise<void> {
  const dir = remote.slice(0, remote.lastIndexOf("/"));
  await sb.process.executeCommand(`mkdir -p ${dir} && chown -R daytona:daytona ${dir}`);
  if (typeof local === "string") await sb.fs.uploadFile(local, remote, 1800);
  else await sb.fs.uploadFile(local, remote, 1800);
  await sb.process.executeCommand(`chown daytona:daytona ${remote}`);
}

/** A file's contents, held in memory: for a small file, such as a grill's round. Throws when there is no such file. */
export async function readFile(sb: Sandbox, remote: string): Promise<Buffer> {
  return sb.fs.downloadFile(remote, 120);
}

export async function download(sb: Sandbox, remote: string, local: string): Promise<void> {
  await sb.fs.downloadFile(remote, local, 1800);
}

/**
 * Starts a long command in its own background session, writing its output to a log file.
 * Returns the command id; poll it with `exitCodeOf`.
 * Safe to repeat, as a step retried after a deploy cut it off does: a session that already ran its
 * command returns that command's id rather than starting a second one.
 */
export async function startBackground(sb: Sandbox, sessionId: string, cmd: string): Promise<string> {
  const existing = await sb.process.getSession(sessionId).catch(() => null);
  const started = existing?.commands?.at(-1);
  if (started) return started.id;
  if (!existing) await sb.process.createSession(sessionId);
  const res = await sb.process.executeSessionCommand(sessionId, { command: asDaytona(cmd), runAsync: true });
  if (!res.cmdId) throw new Error(`no command id for session ${sessionId}`);
  return res.cmdId;
}

/** The exit code, or null while the command is still running. */
export async function exitCodeOf(sb: Sandbox, sessionId: string, cmdId: string): Promise<number | null> {
  const c = await sb.process.getSessionCommand(sessionId, cmdId);
  return c.exitCode ?? null;
}

/** When the snapshot runs start from was built. */
export async function snapshotCreatedAt(name: string): Promise<string> {
  const snap = await daytona().snapshot.get(name);
  return new Date(snap.createdAt).toISOString();
}

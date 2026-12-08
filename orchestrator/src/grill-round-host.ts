// A grill's visual rounds, hosted: the I/O around grill-rounds.ts's decisions. When a grill's
// session reports a round (grill-runtime.ts, from the wire's `round` event), `hostRounds` copies
// the questionnaire off the runner (sandbox.ts), keeps it on the data volume under a fresh random
// token, and posts its link in the grill's thread (slack.ts). `grillRoundHandler` serves the kept
// pages at /grill/<token>/round-<n>.html on the orchestrator's HTTP server (server.ts).
//
// The page is copied, not proxied: the runner is usually stopped by the time Oscar clicks, and its
// Daytona preview token opens every port on it, so that token never leaves the orchestrator.
//
// A round's token is drawn for that one hosting and kept nowhere but in the folder's name
// (`<dataDir>/grill-rounds/<token>/round-<n>.html`): no table, and a rewritten round gets a new
// link while the old one keeps showing what Oscar was first sent. The pages stay after the grill
// ends, so the links in its thread keep working; nothing prunes them yet.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { config } from "./config.ts";
import type { GrillRow } from "./db/index.ts";
import { MAX_ROUND_BYTES, ROUND_TOKEN_BYTES, roundFile, roundMessage, roundProblem, roundResponse, roundUrl } from "./grill-rounds.ts";
import { getSandbox, readFile, sh } from "./sandbox.ts";
import { postMessage } from "./slack.ts";

const hostedFile = (token: string, round: number) => path.join(config.dataDir, "grill-rounds", token, `round-${round}.html`);

/** What must never be in a hosted page, a Slack message or a log line: the orchestrator's own credentials, and `more` (the runner's preview token). */
const secrets = (more: readonly string[]): string[] =>
  [...more, config.slackBotToken, config.slackSigningSecret, config.linearWebhookSecret, process.env.DAYTONA_API_KEY, process.env.LINEAR_API_KEY, process.env.GH_TOKEN].filter((s): s is string => !!s);

/**
 * Hosts each round the session reported in a turn, and posts its link in the grill's thread.
 * `previewToken` is the runner's Daytona preview token, which a page holding it is refused for.
 * Never rejects: a round that can't be hosted is said in the thread, without any credential.
 */
export async function hostRounds(grill: GrillRow, rounds: readonly number[], previewToken: string): Promise<void> {
  // Only a grill that was never promoted has no thread, and that one has no session to report a round.
  if (grill.channel === null || grill.threadTs === null) return;
  const thread = { channel: grill.channel, threadTs: grill.threadTs };
  const kept = secrets([previewToken]);
  for (const round of [...new Set(rounds)]) {
    try {
      const { url, html } = await hostRound(grill, round, kept);
      await postMessage({ ...thread, text: roundMessage({ round, url, html }) });
      console.log(`grill ${grill.ticketIdentifier}: round ${round} hosted`);
    } catch (err) {
      const why = kept.reduce((message, secret) => message.replaceAll(secret, "[redacted]"), (err as Error).message);
      console.warn(`grill ${grill.ticketIdentifier}: round ${round} not hosted: ${why}`);
      await postMessage({ ...thread, text: `:warning: Round ${round}'s questionnaire is written, but I couldn't host it: ${why}` }).catch(() => {});
    }
  }
}

/** Copies one round off the grill's runner onto the data volume, and gives its link and its HTML. */
async function hostRound(grill: GrillRow, round: number, kept: readonly string[]): Promise<{ url: string; html: string }> {
  if (!config.publicUrl) throw new Error("FACTORY_PUBLIC_URL is not set, so there's no address to link it at");
  if (!grill.sandboxId) throw new Error("the grill has no runner");
  const sb = await getSandbox(grill.sandboxId);
  // Before the copy: the whole file is held in memory.
  const bytes = Number((await sh(sb, `stat -c %s ${roundFile(round)}`, 30)).trim());
  if (!(bytes <= MAX_ROUND_BYTES)) throw new Error(`it is ${Math.ceil(bytes / 1024 / 1024)} MB, and a questionnaire may be ${MAX_ROUND_BYTES / 1024 / 1024} MB at most`);
  const page = await readFile(sb, roundFile(round));
  const problem = roundProblem(page, kept);
  if (problem) throw new Error(problem);
  const token = randomBytes(ROUND_TOKEN_BYTES).toString("base64url");
  const file = hostedFile(token, round);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, page, { mode: 0o600 });
  return { url: roundUrl(config.publicUrl, token, round), html: page.toString("utf8") };
}

/** The Node handler for /grill/…: a hosted round to whoever holds its link, and a bare 404 to anyone else. */
export function grillRoundHandler(): (req: http.IncomingMessage, res: http.ServerResponse) => void {
  // `roundResponse` asks only for a token and a number it has checked the shape of, so the path stays in the folder.
  const read = (token: string, round: number) => {
    try {
      return fs.readFileSync(hostedFile(token, round));
    } catch {
      return null;
    }
  };
  return (req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    const { status, headers, body } = roundResponse({ method: req.method ?? "GET", pathname }, read);
    res.writeHead(status, headers).end(body ?? undefined);
  };
}

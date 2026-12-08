// The orchestrator's HTTP server, and its sweeps (sweeps/index.ts). Inngest calls the functions at
// /api/inngest, Linear's webhook calls /webhooks/linear (linear-webhook.ts), Slack's Events API calls
// /webhooks/slack (slack-webhook.ts), Oscar's browser opens a grill's hosted round at /grill/…
// (grill-round-host.ts), and Fly's health check calls /health. Inngest's own endpoint answers an unsigned GET with 401 in production, so it can't
// be the health check.
import http from "node:http";
import { serve } from "inngest/node";
import { assertCheckoutCurrent } from "./checkout.ts";
import { config } from "./config.ts";
import { clocks } from "./functions/clock.ts";
import { digestClock } from "./functions/digest.ts";
import { pickUpBackstop, pickUpTickets } from "./functions/pick-up-tickets.ts";
import { runCancelled } from "./functions/run-cancelled.ts";
import { runTicket } from "./functions/run-ticket.ts";
import { watchSubTickets } from "./functions/watch.ts";
import { grillRoundHandler } from "./grill-round-host.ts";
import { inngest } from "./inngest.ts";
import { linearWebhookHandler } from "./linear-webhook.ts";
import { slackWebhookHandler } from "./slack-webhook.ts";
import { startSweeps } from "./sweeps/index.ts";

await assertCheckoutCurrent();

const functions = serve({ client: inngest, functions: [pickUpTickets, pickUpBackstop, runTicket, runCancelled, watchSubTickets, digestClock, ...clocks] });

const linearWebhook = linearWebhookHandler();
const slackWebhook = slackWebhookHandler();
const grillRound = grillRoundHandler();

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  if (pathname === "/api/inngest") return functions(req, res);
  if (pathname === "/webhooks/linear" && linearWebhook) return linearWebhook(req, res);
  if (pathname === "/webhooks/slack" && slackWebhook) return slackWebhook(req, res);
  if (pathname.startsWith("/grill/")) return grillRound(req, res);
  if (pathname === "/health") return res.writeHead(200, { "content-type": "text/plain" }).end("ok\n");
  res.writeHead(404).end();
});
server.listen(config.port, () => {
  console.log(`bunny-factory orchestrator on :${config.port}/api/inngest (data: ${config.dataDir})`);
});
startSweeps();

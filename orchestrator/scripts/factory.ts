// The `fac` CLI's commands, run inside the Fly machine by `bin/fac` (over `fly ssh
// console`), so they work on the machine's SQLite directly. The root README.md documents them.
//
//   node scripts/factory.ts status | start | stop | stop --now | refactor [direction] | auto-refactor [on | off] | grill [ticket [--end]]
//
// - `start`: new runs start again (pick-up-tickets and run-ticket check the state, factory_state),
//   and Linear is checked at once for tickets labelled while it was stopped.
// - `stop`: drains. No new run starts; a queued run with no runner yet ends cancelled and keeps its
//   task label (run-ticket, `may-start-runner`); runs that have a runner finish.
// - `stop --now`: also cancels every run in flight: its record closed, its Inngest run cancelled,
//   its runner deleted, and its ticket's task label put back (task.ts, `requeue`).
// - `refactor`: files a refactor-scan ticket, the one its clock files (tasks/refactor-scan/ticket.ts),
//   with the rest of the line as the direction to look in. pick-up-tickets starts the run from its label.
// - `auto-refactor on | off`: whether the candidates a refactor-scan run files are built without asking
//   Oscar (implement) or ask him on the ticket first (explore). Alone, it prints which.
// - `grill <ticket>`: puts the ticket in the grill queue by labelling it `oscar-factory:grill`; the
//   orchestrator's server queues its grill and promotes it in its turn (src/grill-queue.ts).
//   `grill <ticket> --end` takes the label off, which ends its grill and deletes its runner.
//   `grill` alone lists the open grills, in queue order, and the last starts' numbers.
// The screen `status` prints is rendered by src/status.ts.
import { config } from "../src/config.ts";
import { closeIfOpen, getAutoRefactor, getFactoryState, grillStartsRecent, lastGrillStart, openGrillForTicket, openGrills, runsFinished, runsOpen, setAutoRefactor, setFactoryState } from "../src/db/index.ts";
import { volumeSpace } from "../src/disk.ts";
import { renderGrills } from "../src/grill.ts";
import { holdsThePlace } from "../src/grill-lifecycle.ts";
import { inngest, LINEAR_CHANGED, RUN_STOP } from "../src/inngest.ts";
import { GRILL_LABEL, taskLabel } from "../src/labels.ts";
import { applyLabels, createTicket, ticketByIdentifier } from "../src/linear.ts";
import { plural, sandboxName } from "../src/logic.ts";
import { deleteSandbox, snapshotCreatedAt } from "../src/sandbox.ts";
import { renderStatus, type StatusInput } from "../src/status.ts";
import { requeue } from "../src/task.ts";
import { scanTicket } from "../tasks/refactor-scan/ticket.ts";

const USAGE = "Usage: fac status | start | stop | stop --now | refactor [direction] | auto-refactor [on | off] | grill [ticket [--end]]";

async function snapshot(): Promise<StatusInput["snapshot"]> {
  try {
    const name = config.snapshot();
    return { name, createdAt: await snapshotCreatedAt(name) };
  } catch (err) {
    return { error: `couldn't read the snapshot: ${(err as Error).message}` };
  }
}

async function status(): Promise<void> {
  const { state, lastPolledAt } = getFactoryState();
  console.log(
    renderStatus({
      now: new Date(),
      state,
      autoRefactor: getAutoRefactor(),
      polling: config.poll === "on",
      deploy: config.deploy,
      maxRuns: config.maxRuns,
      inFlight: runsOpen()
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((r) => ({ ticket: r.ticketIdentifier, task: r.task, step: r.currentStep, createdAt: r.createdAt })),
      recent: runsFinished(10).map((r) => ({
        ticket: r.ticketIdentifier,
        task: r.task,
        status: r.status,
        createdAt: r.createdAt,
        finishedAt: r.finishedAt!,
        prUrls: r.prUrls,
      })),
      grills: openGrills().map((g) => ({
        ticket: g.ticketIdentifier,
        state: g.state,
        queuedAt: g.queuedAt,
        lastActiveAt: g.lastActiveAt,
        stackReady: holdsThePlace(g.state) ? ((start) => (start ? start.stackSeconds !== null : null))(lastGrillStart(g.id)) : null,
      })),
      lastPolledAt,
      disk: volumeSpace(),
      patExpires: config.patExpires,
      snapshot: await snapshot(),
    }),
  );
}

/**
 * Cancels every run in flight. The record is closed first, so run-cancelled, which the
 * cancellation triggers, finds it closed and leaves its labels to `requeue`.
 */
async function stopNow(): Promise<void> {
  const open = runsOpen();
  for (const run of open) {
    try {
      closeIfOpen(run.id, "cancelled");
      await inngest.send({ name: RUN_STOP, data: { runId: run.id } });
      await deleteSandbox(sandboxName(run.ticketIdentifier, run.id));
      await requeue({ runId: run.id, ticketId: run.ticketId, text: "The run was cancelled by `fac stop --now`. Its runner was deleted." });
      console.log(`Cancelled ${run.ticketIdentifier} (${run.task}): runner deleted, task label put back.`);
    } catch (err) {
      process.exitCode = 1;
      console.error(`Couldn't finish cancelling ${run.ticketIdentifier} (run ${run.id}): ${(err as Error).message}`);
    }
  }
  if (open.length === 0) console.log("No runs were in flight.");
}

/**
 * `fac refactor`: files a refactor-scan ticket now, whatever its clock's throttle says: Oscar asked
 * for this one.
 */
async function scan(direction: string): Promise<void> {
  const ticket = scanTicket(new Date(), config.timeZone, direction);
  const filed = await createTicket({ ...ticket, labels: [taskLabel("refactor-scan")] });
  console.log(`Filed ${filed.identifier}: ${filed.url}`);
  const { state } = getFactoryState();
  if (config.poll !== "on" || state !== "running") console.log("⚠ The factory isn't starting runs now: the scan starts after `fac start`.");
  else console.log("The scan starts in a few seconds, once Linear's webhook arrives.");
}

/** `fac auto-refactor`: with `on` or `off`, sets it for the candidates filed from now on; then prints it. */
function autoRefactor(to: string | undefined): void {
  if (to) setAutoRefactor(to === "on");
  console.log(
    getAutoRefactor()
      ? `Auto-refactor is on: a refactor scan's candidates get ${taskLabel("implement")} and are built without asking you.`
      : `Auto-refactor is off: a refactor scan's candidates get ${taskLabel("explore")}, which asks you on the ticket. Nothing is built until you add ${taskLabel("implement")}.`,
  );
}

/**
 * `fac grill`: with no ticket, the open grills and the last starts; with one, labels it
 * `oscar-factory:grill`, which queues its grill; with `--end`, takes the label off, which ends it.
 * The orchestrator's server does the rest, as for a ticket labelled in Linear. A grill doesn't wait
 * for a slot or for `fac start`: it isn't a run.
 */
async function grill(ticket: string | undefined, end: boolean): Promise<void> {
  if (!ticket) return console.log(renderGrills({ grills: openGrills(), starts: grillStartsRecent(20), now: new Date() }));
  const found = await ticketByIdentifier(ticket.toUpperCase());
  if (!found) throw new Error(`There's no ticket ${ticket.toUpperCase()}`);
  const open = openGrillForTicket(found.identifier);
  if (end) {
    await applyLabels(found.id, { add: [], remove: [GRILL_LABEL] });
    return console.log(open ? `Took ${GRILL_LABEL} off ${found.identifier}: its grill ends and its runner is deleted within seconds, once Linear's webhook arrives.` : `${found.identifier} has no open grill; ${GRILL_LABEL} is off it.`);
  }
  if (open) return console.log(`${found.identifier} already has a grill: ${open.state}.`);
  await applyLabels(found.id, { add: [GRILL_LABEL], remove: [] });
  const ahead = openGrills().length;
  console.log(`Labelled ${found.identifier} ${GRILL_LABEL}: its grill is queued within seconds, once Linear's webhook arrives, ${ahead ? `behind ${plural(ahead, "grill")}` : "and its thread opens in Slack at once"}.`);
  if (config.poll !== "on") console.log("⚠ FACTORY_POLL isn't `on` on this machine, so it grills nothing.");
}

const [command, ...flags] = process.argv.slice(2);
const immediate = flags.length === 1 && flags[0] === "--now";

if (command === "status" && flags.length === 0) {
  await status();
} else if (command === "refactor") {
  await scan(flags.join(" "));
} else if (command === "auto-refactor" && (flags.length === 0 || (flags.length === 1 && ["on", "off"].includes(flags[0]!)))) {
  autoRefactor(flags[0]);
} else if (command === "grill" && (flags.length <= 1 || (flags.length === 2 && flags[1] === "--end")) && /^([A-Za-z]+-\d+)?$/.test(flags[0] ?? "")) {
  await grill(flags[0], flags.length === 2);
} else if (command === "start" && flags.length === 0) {
  setFactoryState("running");
  await inngest.send({ name: LINEAR_CHANGED, data: { source: "fac start" } });
  console.log("Started: tickets labelled while the factory was stopped start now.");
  if (config.poll !== "on") console.log("⚠ FACTORY_POLL isn't `on` on this machine, so it still starts none.");
} else if (command === "stop" && (flags.length === 0 || immediate)) {
  setFactoryState("stopped");
  if (immediate) {
    await stopNow();
  } else {
    const left = runsOpen().length;
    console.log(
      `Stopping: no new runs start. ${plural(left, "run")} in flight: those with a runner finish, ` +
        "queued ones end cancelled and keep their task label. `fac status` shows what's left.",
    );
  }
} else {
  console.error(USAGE);
  process.exitCode = 2;
}

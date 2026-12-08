// Every 5 minutes, on a timer in the orchestrator (sweeps/index.ts) rather than an Inngest cron,
// which would cost executions: the backstop for runs Inngest has lost, such as when the Inngest dev
// server restarts mid-run. A lost run never reaches its own cleanup, onFailure or run-cancelled, so
// it would stay in flight forever, holding one of pick-up-tickets' `maxRuns` slots and its sandbox.
// - A run in flight whose heartbeat (heartbeat.ts) is older than LOST_AFTER_MINUTES is closed as
//   failed: its sandbox deleted, the ticket told, and its labels moved on to human-needed.
// - A factory sandbox whose run this orchestrator has finished is deleted: a run's own delete failed.
//   So is one whose grill has ended (grill-lifecycle.ts, `leftoverGrillSandboxes`).
// - Run folders on the data volume are pruned: older than 30 days, or oldest first while the volume
//   is short of space. Never a run in flight's, the mirrors or factory.db; SQLite rows are kept.
// - A finished run's inputs (`in/`, the repo bundles) are deleted, for runs that ended before their
//   own upload step deleted them. What a retro reads stays.
// It keeps running while the factory is stopped (`fac stop`). One lost run or sandbox that fails
// to clean up doesn't hold up the rest: the next sweep tries it again.
// The pure decisions are `isLostRun`, `leftoverSandboxes` and `runFoldersToPrune` in logic.ts.
import { grillStates, runsOpen, runStatuses } from "../db/index.ts";
import { deleteRunFolder, deleteRunInputs, runFolders, volumeSpace } from "../disk.ts";
import { leftoverGrillSandboxes } from "../grill-lifecycle.ts";
import { isLostRun, leftoverSandboxes, runFoldersToPrune, sandboxName } from "../logic.ts";
import { deleteSandbox, listFactorySandboxes } from "../sandbox.ts";
import { finish } from "../task.ts";

/**
 * Longer than any quiet spell in a live run: Inngest calls it at least every few minutes (the
 * longest wait is run-ticket's 5-minute wait for a runner command to exit), and no single step
 * takes near this long.
 */
const LOST_AFTER_MINUTES = 30;

export async function sweepRuns() {
  const errors: string[] = [];
  const attempt = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      return true;
    } catch (err) {
      errors.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  const lost = runsOpen().filter((r) => isLostRun(r, new Date(), LOST_AFTER_MINUTES));
  const closed: string[] = [];
  for (const run of lost) {
    const ok = await attempt(`close ${run.id}`, async () => {
      await deleteSandbox(sandboxName(run.ticketIdentifier, run.id));
      await finish({
        runId: run.id,
        ticketId: run.ticketId,
        end: { status: "failed", next: "human" },
        text: `The orchestrator lost this run: nothing has driven it for over ${LOST_AFTER_MINUTES} minutes (last seen ${run.lastSeenAt ?? "never"}). Its runner was deleted.`,
        record: { error: `Lost: no heartbeat for ${LOST_AFTER_MINUTES} minutes.` },
      });
    });
    if (ok) closed.push(run.ticketIdentifier);
  }

  const sandboxes = await listFactorySandboxes();
  const statuses = runStatuses(sandboxes.flatMap((s) => (s.runId ? [s.runId] : [])));
  const grillStatesNow = grillStates(sandboxes.flatMap((s) => (s.grillId ? [s.grillId] : [])));
  const leftover = new Set([...leftoverSandboxes(sandboxes, statuses), ...leftoverGrillSandboxes(sandboxes, grillStatesNow)]);
  const deleted: string[] = [];
  for (const sb of sandboxes.filter((s) => leftover.has(s.id))) {
    if (await attempt(`delete ${sb.name}`, () => deleteSandbox(sb.id))) deleted.push(sb.name);
  }

  const inFlight = () => new Set(runsOpen().map((r) => r.id));
  const toPrune = runFoldersToPrune(await runFolders(), inFlight(), volumeSpace(), new Date());
  for (const id of toPrune) deleteRunFolder(id);

  const open = inFlight();
  const inputsDeleted = (await runFolders()).filter((f) => !open.has(f.id) && deleteRunInputs(f.id)).length;

  return { closed, deleted, pruned: toPrune.length, inputsDeleted, errors };
}

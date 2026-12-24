// One run of a task on a ticket. Ports runner/sandbox.sh into Inngest steps.
// This file is what every run shares: bundles in, the Daytona sandbox, catch-up, Claude, the
// structured-output pass, the work out and pushed. It knows no task by name: everything a task adds
// (its settings, its inputs before the run, what it does with the work) comes through the `Task`
// in tasks/<task>/index.ts (see src/task.ts).
// Every ending applies a transition from transitions.ts to the ticket's labels; that is how one
// task hands off to the next. Every step is short; the long parts (catch-up, Claude, the
// structured-output pass) run in background sessions, and the run waits for runner-exits.ts to say
// each has exited.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "../config.ts";
import { closeIfOpen, getFactoryState, recordRunNotification, runStatus, updateRun } from "../db/index.ts";
import { bulkBranch, placeRun } from "../bulk.ts";
import { deleteRunInputs } from "../disk.ts";
import { bundleForRun, importAndPush } from "../git.ts";
import { branchesOnGitHub, commitIdentity, findOpenPr } from "../github.ts";
import { RunHeartbeat } from "../heartbeat.ts";
import { inngest, RUN_REQUESTED, RUN_STOP, RUNNER_EXITED } from "../inngest.ts";
import { applyLabels, downloadUpload, ticketParent } from "../linear.ts";
import { linearUploadUrls, localizeUploads, MAX_UPLOAD_BYTES, uploadPath } from "../linear-uploads.ts";
import { mayStartRuns, parseChangedRepos, sandboxName, shQuote, type Ticket } from "../logic.ts";
import { buildPrompt, SETTINGS_FILE, SKILLS_DIR, TASKS_DIR } from "../prompt.ts";
import { ARTIFACTS, DEADLINE, EVIDENCE_DIR, HOME, RUN_DIR } from "../runner-paths.ts";
import {
  deleteSandbox,
  download,
  exitCodeOf,
  getSandbox,
  sh,
  startBackground,
  startSandbox,
  upload,
} from "../sandbox.ts";
import { passCommand, STRUCTURED_RETRIES } from "../structured.ts";
import { skillsFor, TASKS, type TaskName } from "../tasks.ts";
import { watchExit, type RunnerExited } from "../runner-exits.ts";
import { finish, requeue, type Pass } from "../task.ts";
import { finished } from "../transitions.ts";

/** The structured-output pass's `claude --output-format json` result. */
const PASS_OUT = `${ARTIFACTS}/structured-output.json`;
const PASS_SCHEMA = `${RUN_DIR}/structured-output.schema.json`;
/** The follow-up pass's result, schema and question (`Prepared.followUp`). */
const FOLLOW_UP_OUT = `${ARTIFACTS}/follow-up-output.json`;
const FOLLOW_UP_SCHEMA = `${RUN_DIR}/follow-up.schema.json`;
const FOLLOW_UP_PROMPT = `${RUN_DIR}/follow-up.md`;
/** How long the structured-output pass may take: it only answers from the session, with no tools. */
const PASS_TIMEOUT_SECONDS = 600;
/** How long catch-up may take. */
const CATCH_UP_SECONDS = 1200;
/**
 * How long one wait for a runner command's exit lasts before the run polls the command itself: the
 * fallback when runner-exits.ts lost its watch to a restart, or sent the event before the wait began.
 * Each wait and each poll is an Inngest execution, so this sets what a long command costs.
 */
const EXIT_WAIT_SECONDS = 300;
/** How much of catch-up.log's end a failed catch-up's error keeps: the ticket's failure note shows 1500 characters. */
const CATCH_UP_LOG_TAIL_CHARS = 1300;
/**
 * When Claude counts as hung in a task with no time limit: far longer than any real run, so only a
 * process that will never exit gets here. Without it, a hung run would hold one of `maxRuns` slots
 * until someone noticed, and run into Inngest's cap of 1,000 steps a run (each EXIT_WAIT_SECONDS
 * costs up to two), which would lose its commits. Stopped here, its commits are still collected.
 */
const HUNG_AFTER_MINUTES = 24 * 60;
/**
 * How long a run may last beyond Claude's time limit, for the sandbox's wall-clock lifetime: catch-up,
 * every attempt of the structured-output pass and its follow-up, and half an hour for bundles in and out.
 */
const RUN_OVERHEAD_MINUTES =
  CATCH_UP_SECONDS / 60 + (2 * (STRUCTURED_RETRIES + 1) * PASS_TIMEOUT_SECONDS) / 60 + 30;

/** Playwright MCP, installed and pinned in the snapshot, pointed at its Chromium. Screenshots and videos land in the evidence dir; `devtools` adds the video tools. */
const MCP_CONFIG = {
  mcpServers: {
    playwright: {
      command: "playwright-mcp",
      args: [
        "--headless", "--browser", "chromium", "--executable-path", "/usr/local/bin/chromium",
        "--isolated", "--output-dir", EVIDENCE_DIR, "--viewport-size", "1440,900", "--caps", "devtools",
      ],
    },
  },
};

const runDirFor = (runId: string) => path.join(config.dataDir, "runs", runId);

/** A file on the runner as text, empty when it isn't there. */
const readRunnerFile = async (id: string, remote: string): Promise<string> =>
  (await (await getSandbox(id)).fs.downloadFile(remote).catch(() => Buffer.from(""))).toString("utf8");

type RunRequested = { runId: string; ticket: Ticket; task: TaskName };

/** Only the task's skills reach the runner: tar them from runner-files/skills/. */
async function packSkills(task: TaskName, outFile: string): Promise<void> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await promisify(execFile)("tar", ["czf", outFile, "-C", SKILLS_DIR, ...skillsFor(task)]);
}

export const runTicket = inngest.createFunction(
  {
    id: "run-ticket",
    triggers: [{ event: RUN_REQUESTED }],
    // Not what caps runs: Inngest counts only steps that are executing, and a run spends most of
    // its life waiting (step.waitForEvent), which frees the slot. pick-up-tickets keeps at most
    // `maxRuns` in flight (pick-up-tickets.ts); this only matches it, so every run's steps can execute.
    concurrency: { limit: config.maxRuns },
    // Records a heartbeat on every call, so sweep-runs can tell a run Inngest has lost.
    middleware: [RunHeartbeat],
    // `fac stop --now` closes the run's record and moves its labels itself, then cancels it here.
    cancelOn: [{ event: RUN_STOP, match: "data.runId" }],
    retries: 2,
    onFailure: async ({ event, step }) => {
      // Backstop: the run's own cleanup normally does this. The record is closed first, or the
      // pick-up-tickets would see a run in flight and never pick the ticket up again.
      const { runId, ticket, task } = event.data.event.data as RunRequested;
      await step.run("delete-leftover-sandbox", () => deleteSandbox(sandboxName(ticket.identifier, runId)));
      await step.run("mark-stopped", async () => {
        // `fac stop --now` already requeued it: its labels stay as they are.
        if (runStatus(runId) === "cancelled") return;
        if (closeIfOpen(runId, "failed")) recordRunNotification(runId, "held", "The run failed before it could report its end.");
        await applyLabels(ticket.id, finished(task, { status: "failed", next: "human" }));
      });
    },
  },
  async ({ event, step }) => {
    const { runId, ticket, task } = event.data as RunRequested;
    const settings = TASKS[task];
    const { timeLimitMinutes } = settings;
    /** When the engine stops Claude: the task's limit, or as hung. */
    const stopAfterMinutes = timeLimitMinutes ?? HUNG_AFTER_MINUTES;
    const localDir = runDirFor(runId);
    let sandboxId: string | null = null;

    try {
      // 0. Where the run works: its base (main, the parent's bulk branch, or the one the task chose
      // from the ticket) and its branch (the ticket's own, or a bulk parent's bulk branch). See src/bulk.ts.
      // `place-run-on-base`, not `place-run`: the return gained `missingBase` (coding standards, rule 9).
      const placement = await step.run("place-run-on-base", async () => {
        const parent = await ticketParent(ticket.id);
        const chosenBase = settings.base?.(ticket) ?? null;
        const existing = await branchesOnGitHub([
          bulkBranch(ticket.identifier),
          ...(parent ? [bulkBranch(parent.identifier)] : []),
          ...(chosenBase ? [chosenBase] : []),
        ]);
        const placed = placeRun({ ticket, parent, bulkBranchExists: (name) => existing.includes(name), chosenBase });
        // Only a chosen base can be missing: the mirrors would quietly start it at main.
        return { ...placed, missingBase: chosenBase && !existing.includes(chosenBase) ? chosenBase : null };
      });
      const { base, branch } = placement;
      if (placement.missingBase) {
        const text = `Not running \`${task}\`: no repo has the branch \`${placement.missingBase}\` on GitHub. Fix the ticket's branch, then add the label again.`;
        await step.run("stop-on-missing-base", () => finish({ runId, ticketId: ticket.id, end: { status: "failed", next: "human" }, text, record: {} }));
        return { status: "failed" as const, prUrls: [], baseShas: {} };
      }
      if (placement.bulkParent && !settings.onBulkParent) {
        const allowed = (Object.keys(TASKS) as TaskName[]).filter((t) => TASKS[t].onBulkParent).map((t) => `\`${t}\``).join(", ");
        const text = `Not running \`${task}\`: ${ticket.identifier} is a bulk parent, a container for its sub-tickets. Only ${allowed} runs on it, to fix the PR from \`${branch}\` into \`${base}\`.`;
        await step.run("stop-on-bulk-parent", () => finish({ runId, ticketId: ticket.id, end: { status: "failed", next: "human" }, text, record: {} }));
        return { status: "failed" as const, prUrls: [], baseShas: {} };
      }

      // 1. Bundles of an up-to-date base, built from the orchestrator's mirrors, plus the ticket's branch
      // from every repo that has it on GitHub, unless the task never touches it.
      const usesBranch = settings.branch !== "none";
      // Only a task that builds on the branch pushes: `read` checks it out, and anything committed stays on the runner.
      const pushes = settings.branch === "optional" || settings.branch === "required";
      const { baseShas, heads } = await step.run("bundle-main", async () => {
        const shas: Record<string, string> = {};
        const found: Record<string, string> = {};
        for (const repo of config.repos) {
          const bundled = await bundleForRun(repo, path.join(localDir, "in", `${repo}.bundle`), base, usesBranch ? branch : null);
          shas[repo] = bundled.base;
          const head = bundled.head;
          if (head) found[repo] = head;
        }
        return { baseShas: shas, heads: found };
      });
      const onGitHub = Object.keys(heads);
      if ((settings.branch === "required" || settings.branch === "read") && onGitHub.length === 0) {
        throw new Error(`Nothing to ${task}: no repo has the branch \`${branch}\` on GitHub.`);
      }

      // The open PR of each repo with the branch, looked up once: the run opens none until it ends.
      const openPrs = await step.run("find-open-prs", async () => {
        const found: Record<string, string> = {};
        for (const repo of onGitHub) {
          const url = await findOpenPr(repo, branch);
          if (url) found[repo] = url;
        }
        return found;
      });

      // 1b. The task's own inputs, gathered before the sandbox exists. The task may end the run
      // here instead, when there is nothing for an agent to do.
      const prepared = await settings.prepare({ step, runId, ticket, branch, base, localDir, timeLimitMinutes, baseShas, heads, openPrs });
      if ("stop" in prepared) {
        const { end, text, record } = prepared.stop;
        await step.run("stop-before-runner", () => finish({ runId, ticketId: ticket.id, end, text, record: record ?? {} }));
        return { status: end.status, prUrls: [], baseShas };
      }
      const { pass } = prepared;

      // 1c. `fac stop` drains: a run with no runner yet ends here, cancelled, and its ticket stays
      // queued. Checked again here, not only by pick-up-tickets, since a run may wait in Inngest's queue.
      const mayStart = await step.run("may-start-runner", () => mayStartRuns(config.poll, getFactoryState().state));
      if (!mayStart) {
        await step.run("requeue", () =>
          requeue({ runId, ticketId: ticket.id, text: "The factory was stopped before this run got a runner." }),
        );
        return { status: "cancelled" as const, prUrls: [], baseShas };
      }

      // 2. The sandbox. Looked up by name first so a retried step doesn't create a second one; one a
      // cut-off attempt left half-created is waited for. One that doesn't start is deleted, so the
      // retry gets a new one (startSandbox).
      sandboxId = await step.run("create-sandbox", async () => {
        const name = sandboxName(ticket.identifier, runId);
        const id = await startSandbox(name, runId, stopAfterMinutes + RUN_OVERHEAD_MINUTES);
        updateRun(runId, { status: "running", sandboxId: id, snapshot: config.snapshot(), branch });
        return id;
      });
      const id = sandboxId;

      /** Starts a long command in its own Daytona session, and watches it (runner-exits.ts). */
      const startWatched = async (session: string, cmd: string): Promise<string> => {
        const cmdId = await startBackground(await getSandbox(id), session, cmd);
        watchExit({ runId, sandboxId: id, session, cmdId });
        return cmdId;
      };
      /**
       * Waits up to `maxSeconds` for the command to exit: its exit code, or null at the time limit.
       * Each wait ends on runner-exits.ts's event or after EXIT_WAIT_SECONDS, when one poll checks the
       * command itself and watches it again.
       */
      const waitForExit = async (session: string, cmdId: string, maxSeconds: number): Promise<number | null> => {
        let exit: number | null = null;
        for (let i = 0; exit === null && i < Math.ceil(maxSeconds / EXIT_WAIT_SECONDS); i++) {
          const exited = await step.waitForEvent(`${session}-exit-${i}`, {
            event: RUNNER_EXITED,
            timeout: `${EXIT_WAIT_SECONDS}s`,
            if: `async.data.runId == event.data.runId && async.data.session == '${session}'`,
          });
          exit = exited
            ? (exited.data as RunnerExited).exitCode
            : await step.run(`${session}-poll-${i}`, async () => {
                const code = await exitCodeOf(await getSandbox(id), session, cmdId);
                if (code === null) watchExit({ runId, sandboxId: id, session, cmdId });
                return code;
              });
        }
        return exit;
      };

      // 3. Bundles, Claude's settings, the task's skills, prompt, docs, Linear uploads and MCP config in. Each repo checks the branch out
      // from its own bundle where it's on GitHub, and from the new base elsewhere. A task that never
      // touches the branch gets a detached `origin/<base>`, so a commit has nowhere to go.
      await step.run("upload-and-checkout", async () => {
        const sb = await getSandbox(id);
        for (const repo of config.repos) {
          await upload(sb, path.join(localDir, "in", `${repo}.bundle`), `${RUN_DIR}/in/${repo}.bundle`);
        }
        const skillsTgz = path.join(localDir, "in", "skills.tgz");
        await packSkills(task, skillsTgz);
        await upload(sb, skillsTgz, `${RUN_DIR}/skills.tgz`);
        await upload(sb, SETTINGS_FILE, `${HOME}/.claude/settings.json`);
        // Linear uploads (a ticket's mockup, a comment's screenshot) need the Linear API key, which
        // the runner never holds: the runner gets local copies, and the prompt points at them.
        const linked = buildPrompt({ task, ticket, branch, base, timeLimitMinutes, vars: prepared.vars });
        const copies: Record<string, string> = {};
        for (const url of linearUploadUrls(linked)) {
          const file = await downloadUpload(url, MAX_UPLOAD_BYTES);
          if (!file) continue;
          const remote = uploadPath(Object.keys(copies).length + 1, file.contentType);
          await upload(sb, file.data, remote);
          copies[url] = remote;
        }
        const prompt = localizeUploads(linked, copies);
        fs.writeFileSync(path.join(localDir, "prompt.md"), prompt);
        await upload(sb, Buffer.from(prompt), `${RUN_DIR}/prompt.md`);
        for (const doc of settings.docs) await upload(sb, path.join(TASKS_DIR, task, doc), `${RUN_DIR}/${doc}`);
        for (const [remote, content] of Object.entries(prepared.inputs)) await upload(sb, Buffer.from(content), remote);
        if (settings.browser) await upload(sb, Buffer.from(JSON.stringify(MCP_CONFIG)), `${RUN_DIR}/mcp.json`);
        if (pass) {
          await upload(sb, Buffer.from(pass.schema), PASS_SCHEMA);
          await upload(sb, path.join(TASKS_DIR, task, "extract.md"), `${RUN_DIR}/extract.md`);
        }
        const who = await commitIdentity();
        const repos = config.repos.join(" ");
        const withBranch = ` ${onGitHub.join(" ")} `;
        await sh(
          sb,
          `set -euo pipefail; mkdir -p ${EVIDENCE_DIR}
           rm -rf ~/.claude/skills && mkdir -p ~/.claude/skills && tar xzf ${RUN_DIR}/skills.tgz -C ~/.claude/skills
           for r in ${repos}; do
             cd ~/bunny/$r
             git fetch -q --no-tags ${RUN_DIR}/in/$r.bundle +refs/heads/${shQuote(base)}:refs/remotes/origin/${shQuote(base)}
             start=origin/${shQuote(base)}
             if [[ ${shQuote(withBranch)} == *" $r "* ]]; then
               git fetch -q --no-tags ${RUN_DIR}/in/$r.bundle +refs/heads/${shQuote(branch)}:refs/remotes/origin/${shQuote(branch)}
               start=origin/${shQuote(branch)}
             fi
             ${usesBranch ? `git checkout -q -f -B ${shQuote(branch)} "$start"` : `git checkout -q -f --detach "$start"`}
             git config user.name ${shQuote(who.name)}
             git config user.email ${shQuote(who.email)}
           done`,
          600,
        );
        // The runner has its own copies now. Last, so a retry of this step still finds the bundles.
        deleteRunInputs(runId);
      });

      // 4. Catch-up: gems, npm, migrations, then the stack, for a task that uses it. Last, it puts back
      // the package-lock.json files npm rewrote, so every repo starts with a clean `git status`. Runs in the
      // background and is waited for. Inngest replays this function for every step, so wall-clock
      // times are taken inside steps. Flipping a task's `stack` changes its steps: deploy that with
      // none of its runs in flight (coding standards, rule 9).
      if (settings.stack) {
        const catchUp = await step.run("start-catch-up", async () => ({
          startedAt: Date.now(),
          cmdId: await startWatched(
            "catch-up",
            `set -o pipefail; { bunny-stack up && bunny-stack run api env RAILS_ENV=test bin/rails db:prepare && bunny-stack smoke && for r in ${config.repos.join(" ")}; do git -C ~/bunny/$r checkout -q -- package-lock.json 2>/dev/null || true; done; } > ${ARTIFACTS}/catch-up.log 2>&1`,
          ),
        }));
        const catchUpExit = await waitForExit("catch-up", catchUp.cmdId, CATCH_UP_SECONDS);
        if (catchUpExit !== 0) {
          // The sandbox is deleted on failure: keep its artifacts and stack logs in the run's
          // folder, and put the end of catch-up.log in the error, which goes on the ticket.
          const logTail = await step.run("save-catch-up-log", async () => {
            const sb = await getSandbox(id);
            const tail = await sh(
              sb,
              `tar czf ${RUN_DIR}/artifacts.tgz -C ~ artifacts bunny/.stack/logs 2>/dev/null
               tail -n 40 ${ARTIFACTS}/catch-up.log 2>/dev/null | tail -c ${CATCH_UP_LOG_TAIL_CHARS}; true`,
            );
            await download(sb, `${RUN_DIR}/artifacts.tgz`, path.join(localDir, "artifacts.tgz")).catch(() => {});
            return tail.trim();
          });
          const why = catchUpExit === null ? "timed out" : `exited ${catchUpExit}`;
          throw new Error(
            logTail ? `catch-up ${why}; the end of catch-up.log:\n\n${logTail}` : `catch-up ${why}; catch-up.log is empty`,
          );
        }
        await step.run("record-catch-up", () =>
          updateRun(runId, { catchUpSeconds: Math.round((Date.now() - catchUp.startedAt) / 1000) }),
        );
      }

      // 5. Claude, headless, in the background, with the Playwright browser if the task gets one. The
      // deadline, when the task has one, is written first, so the agent can read the minutes left (it
      // has no clock of its own).
      const writeDeadline = timeLimitMinutes === null ? "" : `echo $(( $(date -u +%s) + ${timeLimitMinutes * 60} )) > ${DEADLINE} && `;
      const mcp = settings.browser ? `--mcp-config ${RUN_DIR}/mcp.json ` : "";
      const claude = await step.run("start-claude", async () =>
        startWatched(
          "claude",
          `${writeDeadline}cd ~/bunny && claude -p --dangerously-skip-permissions ${mcp}--output-format stream-json --verbose < ${RUN_DIR}/prompt.md > ${ARTIFACTS}/claude.jsonl 2> ${ARTIFACTS}/claude.stderr`,
        ),
      );

      // 6. Wait until Claude exits, or the time is up.
      const claudeExit = await waitForExit("claude", claude, stopAfterMinutes * 60);
      const timedOut = claudeExit === null;
      if (timedOut) {
        await step.run("stop-claude", async () =>
          sh(await getSandbox(id), "sudo pkill -f '[c]laude -p' || true"),
        );
      }
      await step.run("record-claude", () => updateRun(runId, { claudeExitCode: claudeExit }));

      // 6b. The structured-output pass: resume the session (or start a fresh one, `Pass.fresh`) with
      // no tools and ask for JSON the CLI checks against the schema. The orchestrator checks it again
      // with the same zod schema; on failure it asks again with the error, up to STRUCTURED_RETRIES times. The orchestrator,
      // not the agent, posts the result. Returns the last error, or null when the output is good.
      // `name` prefixes its step ids and files: `extract` for the pass, `follow-up` for its follow-up.
      const structuredPass = async (
        { parse, retryPrompt, fresh }: Pass,
        files: { name: string; prompt: string; schema: string; out: string },
      ): Promise<string | null> => {
        const { name } = files;
        let lastError: string | null = null;
        for (let attempt = 0; attempt <= STRUCTURED_RETRIES; attempt++) {
          const promptFile = attempt === 0 ? files.prompt : `${RUN_DIR}/${name}-retry-${attempt}.md`;
          const started = await step.run(`start-${name}-${attempt}`, async () => {
            const sb = await getSandbox(id);
            if (attempt > 0) await upload(sb, Buffer.from(retryPrompt(lastError!)), promptFile);
            // Without `fresh`, every attempt resumes the run's own session; with it, every attempt starts anew.
            return startWatched(
              `${name}-${attempt}`,
              passCommand({
                prompt: promptFile,
                firstPrompt: files.prompt,
                retry: attempt > 0,
                fresh: fresh ?? null,
                schema: files.schema,
                out: files.out,
                stderr: `${ARTIFACTS}/${name}-${attempt}.stderr`,
                transcript: `${ARTIFACTS}/claude.jsonl`,
              }),
            );
          });
          const exit = await waitForExit(`${name}-${attempt}`, started, PASS_TIMEOUT_SECONDS);
          if (exit === null) {
            // A pass that ran out of time would likely do so again: stop, and go on without its output.
            await step.run(`stop-${name}-${attempt}`, async () =>
              sh(await getSandbox(id), "sudo pkill -f '[c]laude -p .*--json-schema' || true"),
            );
            return `The pass timed out after ${PASS_TIMEOUT_SECONDS / 60} minutes.`;
          }
          lastError = await step.run(`check-${name}-${attempt}`, async () => {
            const sb = await getSandbox(id);
            const text = await sb.fs.downloadFile(files.out).catch(() => Buffer.from(""));
            const stderr = await sb.fs.downloadFile(`${ARTIFACTS}/${name}-${attempt}.stderr`).catch(() => Buffer.from(""));
            const parsed = parse(text.toString("utf8"), stderr.toString("utf8"));
            return parsed.ok ? null : parsed.error;
          });
          if (lastError === null) return null;
        }
        return lastError;
      };

      // A pass that needs a file the agent didn't write has nothing to extract.
      const needs = pass?.needs;
      const runPass =
        pass !== null &&
        (!needs ||
          (await step.run(`check-${task}`, async () =>
            (await sh(await getSandbox(id), `test -s ${needs} && echo yes || echo no`)).trim() === "yes",
          )));
      const passError = runPass ? await structuredPass(pass, { name: "extract", prompt: `${RUN_DIR}/extract.md`, schema: PASS_SCHEMA, out: PASS_OUT }) : null;

      // 6c. The follow-up pass, when the task asks one from the pass's output: the same session (or
      // a fresh one, as the follow-up's `fresh` says), asked once more before the runner is gone.
      let followUp: { structured: string; passError: string | null } | null = null;
      if (runPass && passError === null && prepared.followUp) {
        const output = await step.run("read-pass-output", () => readRunnerFile(id, PASS_OUT));
        const asked = await prepared.followUp.ask(output);
        if (asked) {
          await step.run("upload-follow-up", async () => {
            const sb = await getSandbox(id);
            await upload(sb, Buffer.from(asked.schema), FOLLOW_UP_SCHEMA);
            await upload(sb, Buffer.from(asked.prompt), FOLLOW_UP_PROMPT);
          });
          const error = await structuredPass(asked, { name: "follow-up", prompt: FOLLOW_UP_PROMPT, schema: FOLLOW_UP_SCHEMA, out: FOLLOW_UP_OUT });
          const structured = await step.run("read-follow-up-output", async () => {
            const text = await readRunnerFile(id, FOLLOW_UP_OUT);
            fs.writeFileSync(path.join(localDir, path.basename(FOLLOW_UP_OUT)), text);
            return text;
          });
          followUp = { structured, passError: error };
        }
      }

      // 7. Artifacts out, the task's files, plus a bundle per repo with new commits: since the
      // branch's head on GitHub, or since the base where it isn't there yet; none for a task that never
      // pushes. Happens on success, failure and timeout.
      const changed = await step.run("collect", async () => {
        const sb = await getSandbox(id);
        const out = await sh(
          sb,
          `set -uo pipefail; mkdir -p ${RUN_DIR}/out
           for r in ${config.repos.join(" ")}; do
             cd ~/bunny/$r
             git status --short > ${ARTIFACTS}/git-status-$r.txt
             start=origin/${shQuote(base)}
             git rev-parse -q --verify refs/remotes/origin/${shQuote(branch)} >/dev/null && start=origin/${shQuote(branch)}
             n=${pushes ? `$(git rev-list --count "$start"..${shQuote(branch)})` : "0"}
             [ "$n" -gt 0 ] && git bundle create -q ${RUN_DIR}/out/$r.bundle origin/${shQuote(base)}..${shQuote(branch)} 2>/dev/null
             echo "$r $n"
           done
           tar czf ${RUN_DIR}/artifacts.tgz -C ~ artifacts .claude/projects bunny/.stack/logs 2>/dev/null; true`,
          600,
        );
        const repos = parseChangedRepos(out);
        fs.mkdirSync(path.join(localDir, "out"), { recursive: true });
        await download(sb, `${RUN_DIR}/artifacts.tgz`, path.join(localDir, "artifacts.tgz"));
        for (const { repo } of repos) {
          await download(sb, `${RUN_DIR}/out/${repo}.bundle`, path.join(localDir, "out", `${repo}.bundle`));
        }
        // Each file is also kept in the run's folder, under its own name.
        const read = async (remote: string) => {
          const text = await sb.fs.downloadFile(remote).catch(() => Buffer.from(""));
          fs.writeFileSync(path.join(localDir, path.basename(remote)), text);
          return text.toString("utf8");
        };
        const files: Record<string, string> = {};
        for (const [key, remote] of Object.entries(prepared.outputs)) files[key] = await read(remote);
        return { repos, files, structured: await read(PASS_OUT) };
      });

      // The sandbox is no longer needed; free it before talking to GitHub.
      await step.run("delete-sandbox", () => deleteSandbox(id));
      sandboxId = null;

      // 8. New commits to GitHub, without force: a branch that moved meanwhile fails the push
      // rather than losing work. Returns each repo's head after the push.
      const pushed = changed.repos.map((r) => r.repo);
      const newHeads = await step.run("push", async () => {
        const after: Record<string, string> = { ...heads };
        for (const repo of pushed) {
          after[repo] = await importAndPush(repo, path.join(localDir, "out", `${repo}.bundle`), branch);
        }
        return after;
      });
      const commits = changed.repos.reduce((n, r) => n + r.commits, 0);

      // 9. The task posts its result and reports on the ticket.
      const { status, prUrls } = await prepared.conclude({
        files: changed.files,
        structured: changed.structured,
        passError,
        followUp,
        timedOut,
        pushed,
        newHeads,
        commits,
      });
      return { status, prUrls, baseShas };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const stuck = sandboxId;
      if (stuck) await step.run("delete-sandbox-after-failure", () => deleteSandbox(stuck));
      await step.run("report-failure", () =>
        finish({
          runId,
          ticketId: ticket.id,
          end: { status: "failed", next: "human" },
          text: `The run failed:\n\n\`\`\`\n${message.slice(0, 1500)}\n\`\`\``,
          record: { error: message },
        }),
      );
      throw err;
    }
  },
);

// A grill's visual rounds, decided: what the session is told about writing a round's questionnaire
// on the runner, where a round's file is there, what its link is and which request asks for it,
// whether a questionnaire can be hosted, and what Oscar is told when one is. Pure: no I/O.
// grill-round-host.ts does the I/O around it: it copies a round off the runner (sandbox.ts) when
// the session reports one (grill-session.ts, the `round` event), keeps it on the data volume,
// posts the link in the grill's thread (slack.ts) and serves it at /grill/… (server.ts).
//
// A round is one pass of the `grilling` skill over the open questions. Every round is a
// questionnaire, an HTML page the `grill-visual` skill has the session write, text-only ones
// included: GRILLING overrides the skill's rule that asks those in chat.
import { escape } from "./digest.ts";
import { HOME } from "./runner-paths.ts";

/** A round's number: from 1, as the session counts them, and never more than four digits. */
export const isRound = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 9999;

/** Where the session writes its rounds on the runner: under the grill's folder (grill-runtime.ts, `GRILL_DIR`), and what the agent server watches (runner-files/grill-server/server.mjs). */
export const ROUNDS_DIR = `${HOME}/grill/rounds`;

/** A round's questionnaire on the runner. */
export const roundFile = (round: number): string => `${ROUNDS_DIR}/round-${round}.html`;

/**
 * A hosted round's token: 32 random bytes in base64url, which grill-round-host.ts draws afresh
 * for every round it hosts. It is all that guards a round, so nothing about it comes from the
 * ticket, the grill or the round's number.
 */
export const ROUND_TOKEN_BYTES = 32;
const ROUND_PATH = /^\/grill\/([A-Za-z0-9_-]{43})\/round-([1-9]\d{0,3})\.html$/;

/** A hosted round's link, under the orchestrator's public URL. */
export function roundUrl(publicUrl: string, token: string, round: number): string {
  return `${publicUrl.replace(/\/+$/, "")}/grill/${token}/round-${round}.html`;
}

/** The round a request's path asks for, or null when the path isn't exactly a round's. */
export function roundRequest(pathname: string): { token: string; round: number } | null {
  const m = ROUND_PATH.exec(pathname);
  return m ? { token: m[1]!, round: Number(m[2]) } : null;
}

export type RoundResponse = { status: number; headers: Record<string, string>; body: Buffer | null };

/**
 * The answer to a request under /grill/: the hosted round, which `read` gives by token and number
 * (null when there is none), or a bare 404 that says nothing about why. The page is the session's
 * own writing and may load a script from a CDN (Mermaid), so it is never cached, never indexed, and
 * no request it makes carries its address, which holds the token.
 */
export function roundResponse({ method, pathname }: { method: string; pathname: string }, read: (token: string, round: number) => Buffer | null): RoundResponse {
  const asked = roundRequest(pathname);
  if (!asked) return { status: 404, headers: {}, body: null };
  if (method !== "GET" && method !== "HEAD") return { status: 405, headers: { allow: "GET, HEAD" }, body: null };
  const page = read(asked.token, asked.round);
  if (!page) return { status: 404, headers: {}, body: null };
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "content-length": String(page.length),
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
  };
  return { status: 200, headers, body: method === "HEAD" ? null : page };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };
const text = (attribute: string) => attribute.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, name: string) => ENTITIES[name]!).replace(/\s+/g, " ").trim();
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((v) => v !== undefined);

/**
 * A questionnaire's questions on one line, such as `Q1 Where the total lives · Q2 Empty state`:
 * the number and short title that grill-visual's template puts on each question's `<section>`
 * (`data-q`, `data-title`). Null when the page has none, as a page not built on the template.
 */
export function questionIndex(html: string): string | null {
  const questions = [...html.matchAll(/<section\b[^>]*>/g)].flatMap(([tag]) => {
    const q = attribute(tag, "data-q");
    const title = attribute(tag, "data-title");
    return q && title && text(title) ? [`${text(q)} ${text(title)}`] : [];
  });
  return questions.length ? questions.join(" · ") : null;
}

/** A page that loads something by `file://` path: on Oscar's machine the runner's files aren't there. */
const LOCAL_FILE = /file:\/\//i;

/**
 * What Oscar is told in the grill's thread when a round is hosted (Slack's mrkdwn): its link, the
 * one-line index of its questions, and where his answers go. A page that still points at the
 * runner's disk gets a warning, since its fonts or images won't show.
 */
export function roundMessage({ round, url, html }: { round: number; url: string; html: string }): string {
  const index = questionIndex(html);
  return [
    `*Round ${round}:* <${url}|open the questionnaire>`,
    ...(index ? [escape(index)] : []),
    ...(LOCAL_FILE.test(html) ? [":warning: This page loads a file by `file://` path from the runner, so a font or an image won't show. Ask me to inline it."] : []),
    "Pick your answers there, click *Copy answers*, and paste them in this thread.",
  ].join("\n");
}

/** The most a questionnaire may weigh: three inlined fonts are about 300 KB, and screenshots add to that. */
export const MAX_ROUND_BYTES = 20 * 1024 * 1024;

/**
 * Why a round's file can't be hosted, or null when it can: it's empty, it's too big, or it holds
 * one of `secrets` (the orchestrator's own, such as the Daytona preview token of the runner, which
 * the runner never holds: a page with one in it is never served). Says nothing of the secret.
 */
export function roundProblem(page: Buffer, secrets: readonly string[]): string | null {
  if (page.length > MAX_ROUND_BYTES) return `it is ${Math.ceil(page.length / 1024 / 1024)} MB, and a questionnaire may be ${MAX_ROUND_BYTES / 1024 / 1024} MB at most`;
  const html = page.toString("utf8");
  if (!html.trim()) return "it is empty";
  if (secrets.some((secret) => secret && html.includes(secret))) return "it holds a credential of the factory's";
  return null;
}

/**
 * The part of the session's system prompt (grill.ts, `grillSystemPrompt`) about grilling: the
 * session grills with the read-only `grill-visual` skill, and this says what differs on a runner,
 * where the skill's local-only parts (Oscar's laptop, `open`, fonts by `file://` path) don't hold.
 */
export const GRILLING = `## Grilling

This conversation is a grill of the ticket below: you interview Oscar about it, round by round, until every decision in it is settled. Start with his first message, unless that asks for something else. Between rounds he may ask anything; answer, then go back to the round that's open.

Grill with the \`grill-visual\` skill: read \`~/.claude/skills/grill-visual/SKILL.md\` and follow it, with \`REPOS.md\` and \`template.html\` beside it. You read it by path because the Skill tool won't load a skill marked \`disable-model-invocation\`. Its first line calls \`grilling\`: do that with the Skill tool. Its sub-agent for grounding a round in the repo works here as it's written.

Every round is a questionnaire, unlike what the skill says for a round with no visual question: Oscar answers on the page, never in the thread. Make every question you can visual: for a refactor or any change to how code is structured, show the modules, their callers and the seams before and after each option as diagrams. A question that is truly text gets its section in the questionnaire like any other. Only a reply to something Oscar asked between rounds stays in the thread.

The skill was written for Oscar's laptop. On this runner:

- **Where a round goes.** Write each round's questionnaire to \`~/grill/rounds/round-<n>.html\`, not under \`~/development/_tmp_ignore\`. \`<n>\` counts the rounds from 1. To change a round Oscar hasn't answered, rewrite its file.
- **Handing it over.** Don't run \`open\`, and don't post the file's path or the index of its questions. When your turn ends the runner reports the file, the factory hosts it, and the bot posts its link in the thread with the index, which is read from each question's \`data-q\` and \`data-title\`: keep both on every \`section.q\`, as the template has them. End your reply with one line saying round <n> is ready, then wait.
- **Fonts and images.** Oscar opens the page from the factory's server, in his own browser, where no file of this runner exists. So never load anything by \`file://\` path, by relative path or from \`localhost\`: put each font in its \`@font-face\` as a base64 data URI (\`src: url(data:font/woff;base64,…)\`, from \`base64 -w0 <file>\`), and each image as a data URI too. The page must be whole in its one file. The template's Mermaid loader is fine: it loads from a public CDN.
- **Repos.** \`REPOS.md\`'s paths are relative to \`~/bunny\` here, not \`~/development\`. Its \`@font-face\` block shows which fonts to declare; the files are in \`~/bunny/app/public/fonts\`, and you inline them as above.
- **The template's wording.** Where the template says to paste the answers "into Claude", write "into the Slack thread".
- **Answers.** Oscar pastes the questionnaire's answers into the thread, and they reach you as his next message.
- **No prototype.** There is no \`/prototype\` here. When a static mock can't settle a question, say so in the question and recommend what Oscar should try himself.`;

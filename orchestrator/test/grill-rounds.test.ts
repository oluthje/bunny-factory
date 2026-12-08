// A grill's visual rounds (src/grill-rounds.ts): where a round is on the runner, its link and the
// request that asks for it, whether a questionnaire can be hosted, what Oscar is told when one
// is. What the session is told about writing one is in grill.test.ts, with the rest of its prompt.
import { describe, expect, it } from "vitest";
import { questionIndex, roundFile, roundMessage, roundProblem, roundRequest, roundResponse, roundUrl } from "../src/grill-rounds.ts";

const TOKEN = "KYuweVyWiaLQAqVN_5oZnDlsb3rkRRYRSCAXAnbzShI"; // as 32 random bytes give: 43 url-safe characters

describe("roundFile", () => {
  it("is where the session writes a round's questionnaire on the runner", () => {
    expect(roundFile(2)).toBe("/home/daytona/grill/rounds/round-2.html");
  });
});

describe("roundUrl", () => {
  it("links a round under the orchestrator's public URL, by its token and number", () => {
    expect(roundUrl("https://factory.example/", TOKEN, 2)).toBe(`https://factory.example/grill/${TOKEN}/round-2.html`);
  });
});

describe("roundRequest", () => {
  it("reads the token and the round from a round's path", () => {
    expect(roundRequest(`/grill/${TOKEN}/round-12.html`)).toEqual({ token: TOKEN, round: 12 });
  });

  it("knows no other path: a wrong shape, a short token, a number no round has, a way out of the folder", () => {
    for (const pathname of [
      "/grill",
      `/grill/${TOKEN}`,
      `/grill/${TOKEN}/`,
      `/grill/${TOKEN}/round-0.html`,
      `/grill/${TOKEN}/round-01.html`,
      `/grill/${TOKEN}/round-1.htm`,
      `/grill/${TOKEN}/round-1.html/x`,
      `/grill/${TOKEN}/../round-1.html`,
      `/grill/${TOKEN.slice(1)}/round-1.html`,
      `/grill/..%2F${TOKEN.slice(6)}/round-1.html`,
      "/grill/REC-42/round-1.html",
    ]) {
      expect(roundRequest(pathname), pathname).toBeNull();
    }
  });
});

describe("roundResponse", () => {
  const page = Buffer.from("<!doctype html><title>Round 1</title>");
  const read = (token: string, round: number) => (token === TOKEN && round === 1 ? page : null);

  it("serves a hosted round as HTML that no cache keeps and that tells no other site where it came from", () => {
    const res = roundResponse({ method: "GET", pathname: `/grill/${TOKEN}/round-1.html` }, read);
    expect(res.status).toBe(200);
    expect(res.body).toBe(page);
    expect(res.headers).toMatchObject({
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    });
  });

  it("answers 404 with nothing for a round that isn't hosted, a wrong token, or a path that isn't a round's", () => {
    for (const pathname of [`/grill/${TOKEN}/round-2.html`, `/grill/${"A".repeat(43)}/round-1.html`, "/grill/REC-42/round-1.html"]) {
      expect(roundResponse({ method: "GET", pathname }, read), pathname).toEqual({ status: 404, headers: {}, body: null });
    }
  });

  it("takes only a read", () => {
    expect(roundResponse({ method: "POST", pathname: `/grill/${TOKEN}/round-1.html` }, read).status).toBe(405);
    expect(roundResponse({ method: "HEAD", pathname: `/grill/${TOKEN}/round-1.html` }, read)).toMatchObject({ status: 200, body: null });
  });
});

/** A questionnaire as grill-visual's template shapes it: one `section.q` per question. */
const questionnaire = `<!doctype html><html><head><title>Invoice totals: round 2</title><style>
@font-face { font-family: Markpro; font-weight: 400; src: url(data:font/woff;base64,d09GRgABAAAAA) format("woff"); }
</style></head><body><main>
<section class="q" data-q="Q1" data-title="Where the total lives">
  <h2><span class="qn">Q1</span>Where should the total be computed?</h2>
</section>
<section data-title="Empty state &amp; &lt;errors&gt;" class="q" data-q="Q2"><h2>…</h2></section>
<div class="panel"><textarea data-q="Other"></textarea></div>
</main></body></html>`;

describe("questionIndex", () => {
  it("lists a questionnaire's questions on one line, by number and short title", () => {
    expect(questionIndex(questionnaire)).toBe("Q1 Where the total lives · Q2 Empty state & <errors>");
  });

  it("gives nothing for a page with no question it can read", () => {
    expect(questionIndex("<html><body><h1>Round 1</h1></body></html>")).toBeNull();
  });
});

describe("roundMessage", () => {
  const url = `https://factory.example/grill/${TOKEN}/round-2.html`;

  it("gives Oscar the round's link and its questions on one line, and says where the answers go", () => {
    expect(roundMessage({ round: 2, url, html: questionnaire })).toBe(
      `*Round 2:* <${url}|open the questionnaire>\nQ1 Where the total lives · Q2 Empty state &amp; &lt;errors&gt;\nPick your answers there, click *Copy answers*, and paste them in this thread.`,
    );
  });

  it("still gives the link when the page's questions can't be read", () => {
    expect(roundMessage({ round: 1, url, html: "<html></html>" })).toBe(`*Round 1:* <${url}|open the questionnaire>\nPick your answers there, click *Copy answers*, and paste them in this thread.`);
  });

  it("warns when the page loads a font or an image from the runner's disk, which Oscar's browser can't reach", () => {
    const local = questionnaire.replace("data:font/woff;base64,d09GRgABAAAAA", "file:///home/daytona/bunny/app/public/fonts/MarkPro.woff");
    expect(roundMessage({ round: 2, url, html: local })).toMatch(/\n:warning: .*file:\/\/.*won't show/);
    expect(roundMessage({ round: 2, url, html: questionnaire })).not.toContain(":warning:");
  });
});

describe("roundProblem", () => {
  it("finds nothing wrong with a questionnaire", () => {
    expect(roundProblem(Buffer.from(questionnaire), [])).toBeNull();
  });

  it("refuses an empty file, and one too big to be a questionnaire", () => {
    expect(roundProblem(Buffer.from("  \n"), [])).toMatch(/empty/);
    expect(roundProblem(Buffer.alloc(21 * 1024 * 1024, "a"), [])).toMatch(/20 MB/);
  });

  it("refuses a page that holds a secret of the orchestrator's, and doesn't repeat the secret", () => {
    const secret = "preview-token-7f3a9c";
    const problem = roundProblem(Buffer.from(questionnaire.replace("</main>", `<a href="https://8787-x.proxy.example/?t=${secret}">x</a></main>`)), [secret, ""]);
    expect(problem).toMatch(/credential/);
    expect(problem).not.toContain(secret);
  });
});

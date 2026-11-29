// The structured pass's shell (src/structured.ts): resuming the run's session, or a fresh one given its files.
import { describe, expect, it } from "vitest";
import { passCommand } from "../src/structured.ts";

const base = {
  prompt: "/run/extract.md",
  firstPrompt: "/run/extract.md",
  retry: false,
  schema: "/run/schema.json",
  out: "/a/out.json",
  stderr: "/a/extract-0.stderr",
  transcript: "/a/claude.jsonl",
};

describe("passCommand", () => {
  it("resumes the run's session by default, its id read from the transcript", () => {
    const cmd = passCommand({ ...base, fresh: null });
    expect(cmd).toContain(`grep -m1 -o '"session_id":"[^"]*"' '/a/claude.jsonl'`);
    expect(cmd).toContain(`claude -p --resume "$sid" --tools "" --output-format json --json-schema "$(cat '/run/schema.json')" < '/run/extract.md'`);
  });

  it("with fresh, starts a new session given the prompt and then each file, and never resumes", () => {
    const cmd = passCommand({ ...base, fresh: ["/a/findings.md", "/run/labels.md"] });
    expect(cmd).not.toContain("--resume");
    expect(cmd).toContain(`{ cat '/run/extract.md'; printf '\\n\\n<file path="%s">\\n' '/a/findings.md'; cat '/a/findings.md'; printf '\\n</file>\\n'; printf '\\n\\n<file path="%s">\\n' '/run/labels.md'; cat '/run/labels.md'; printf '\\n</file>\\n'; } | claude -p --tools ""`);
    expect(cmd).toContain(`> '/a/out.json' 2> '/a/extract-0.stderr'`);
  });

  it("a fresh retry asks the first prompt again, with the files, then the retry prompt", () => {
    const cmd = passCommand({ ...base, prompt: "/run/extract-retry-1.md", retry: true, fresh: ["/a/findings.md"] });
    expect(cmd).toMatch(/^cd ~\/bunny\n\{ cat '\/run\/extract\.md'; .*cat '\/a\/findings\.md'; .*cat '\/run\/extract-retry-1\.md'; \} \| claude -p/s);
  });
});

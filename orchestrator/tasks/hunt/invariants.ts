// The invariant list (invariants.md, beside this file) as the orchestrator reads it: hunt's `prepare`
// parses it and looks up the invariant a hunt ticket's `**Invariant:** <id>` line names, stopping
// before any runner on no line or an unknown id. The format is set out at the top of invariants.md.
// Pure: no I/O, so it is unit-tested in invariants.test.ts.

/** The classes where money breaks, as step 3 of the `factory-qa-risk` skill names them. */
export const CLASSES = ["time", "arithmetic", "repetition", "partial-failure", "state-order", "boundaries-of-access"] as const;
export type InvariantClass = (typeof CLASSES)[number];

export type Invariant = {
  /** Kebab-case and stable: a ticket names it. */
  id: string;
  /** The relationship, in one sentence. */
  relationship: string;
  surfaces: string[];
  classes: InvariantClass[];
  /** Where the expectation comes from: `api:<path>`, `docs:<path>`, `schema:<Type.field>`, `arithmetic` or `consistency`, each with an optional note. */
  sources: string[];
};

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FIELDS = ["Relationship", "Surfaces", "Classes", "Source"] as const;

/** The invariants in invariants.md, or what is wrong with the file. */
export function parseInvariants(text: string): { ok: true; invariants: Invariant[] } | { ok: false; error: string } {
  const end = text.search(/^# Open questions\s*$/m);
  const listed = end === -1 ? text : text.slice(0, end);
  const sections = listed.split(/^## /m).slice(1);
  const invariants: Invariant[] = [];
  const problems: string[] = [];
  for (const section of sections) {
    const id = section.slice(0, section.indexOf("\n") === -1 ? undefined : section.indexOf("\n")).trim();
    if (!ID.test(id)) problems.push(`\`${id}\` isn't a kebab-case id.`);
    if (invariants.some((i) => i.id === id)) problems.push(`\`${id}\` is listed twice.`);
    const values: Record<string, string> = {};
    for (const label of FIELDS) {
      const value = new RegExp(`^\\*\\*${label}:\\*\\* (.+)$`, "m").exec(section)?.[1]?.trim();
      if (value) values[label] = value;
      else problems.push(`\`${id}\`: no \`**${label}:**\` line.`);
    }
    const list = (label: string, sep: string) => (values[label] ?? "").split(sep).map((s) => s.trim()).filter(Boolean);
    const classes = list("Classes", ", ");
    for (const c of classes) if (!(CLASSES as readonly string[]).includes(c)) problems.push(`\`${id}\`: \`${c}\` isn't a class.`);
    invariants.push({
      id,
      relationship: values.Relationship ?? "",
      surfaces: list("Surfaces", "; "),
      classes: classes as InvariantClass[],
      sources: list("Source", "; "),
    });
  }
  if (!sections.length) problems.push("No invariants: each is a `## <id>` heading above `# Open questions`.");
  return problems.length ? { ok: false, error: `The invariant list doesn't parse:\n${problems.map((p) => `- ${p}`).join("\n")}` } : { ok: true, invariants };
}

/** The `**Invariant:** <id>` line, on a line of its own, read the way qa reads `**Branch:**`. */
const INVARIANT_LINE = /^\s*\*\*Invariant:\*\*\s*`?([^\s`]+)`?\s*$/m;

/** The invariant a hunt ticket names, or why the run stops, with the ids there are. */
export function invariantOf(description: string, invariants: readonly Invariant[]): { ok: true; invariant: Invariant } | { ok: false; error: string } {
  const ids = `The invariants: ${invariants.map((i) => `\`${i.id}\``).join(", ")}.`;
  const id = INVARIANT_LINE.exec(description)?.[1];
  if (!id) return { ok: false, error: `The ticket has no \`**Invariant:** <id>\` line. ${ids}` };
  const invariant = invariants.find((i) => i.id === id);
  return invariant ? { ok: true, invariant } : { ok: false, error: `\`${id}\` isn't in the invariant list. ${ids}` };
}

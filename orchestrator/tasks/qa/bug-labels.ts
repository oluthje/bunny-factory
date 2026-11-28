// The labels a qa run gives each Bug ticket it files, chosen as the linear-labels skill chooses: from
// each label's description, and each label group's rule (Area takes one, Surface all that apply).
// `prepare` reads the team's labels (src/linear.ts `teamLabels`), this turns them into the rules the
// prompt shows and the structured pass is checked against. The Type group is the factory's: every
// defect is a Bug. Pure: no I/O, so it is unit-tested in bug-labels.test.ts.
import type { TeamLabel } from "../../src/linear.ts";
import { LABEL_PREFIX } from "../../src/labels.ts";

/** The group whose label the factory sets itself: BUG_LABEL. */
const TYPE_GROUP = "Type";

/** A label the run may choose, and why it would. */
export type LabelChoice = { name: string; description: string };

/** A group: `single` takes at most one of its labels, `required` at least one. */
export type LabelGroup = { name: string; description: string; single: boolean; required: boolean; labels: LabelChoice[] };

/** What the run chooses from: the groups, then the labels in none, each with its description. */
export type LabelRules = { groups: LabelGroup[]; loose: LabelChoice[] };

/** Labels the factory or other tools own, never a run's choice: `oscar-factory:…` and `factory:…`. */
const isTooling = (name: string) => name.startsWith(LABEL_PREFIX) || name.startsWith("factory:");

/**
 * The team's labels as rules. A label with no description is left out, as the skill leaves it to a
 * human to name; so is a group with no label left in it. A single-select group whose description
 * says "exactly one" is required.
 */
export function labelRules(labels: readonly TeamLabel[]): LabelRules {
  const choosable = labels.filter((l) => !l.isGroup && l.description && !isTooling(l.name));
  const groups = labels
    .filter((g) => g.isGroup && g.name !== TYPE_GROUP)
    .map((g) => ({
      name: g.name,
      description: g.description ?? "",
      single: g.groupType !== "multiSelect",
      required: g.groupType !== "multiSelect" && /\bexactly one\b/i.test(g.description ?? ""),
      labels: choosable.filter((l) => l.group === g.name).map((l) => ({ name: l.name, description: l.description! })),
    }))
    .filter((g) => g.labels.length);
  const loose = choosable.filter((l) => l.group === null).map((l) => ({ name: l.name, description: l.description! }));
  return { groups, loose };
}

/** The rules for the prompt. */
export function renderLabelRules(rules: LabelRules): string {
  const choice = (l: LabelChoice) => `- \`${l.name}\`: ${l.description}`;
  const groups = rules.groups.map((g) => {
    const take = g.required ? "exactly one" : g.single ? "at most one" : "all that apply";
    return [`**${g.name}** (${take}): ${g.description}`, ...g.labels.map(choice)].join("\n");
  });
  const loose = rules.loose.length ? [["**Other labels** (each one whose description fits)", ...rules.loose.map(choice)].join("\n")] : [];
  return [...groups, ...loose].join("\n\n") || "None.";
}

/** What's wrong with a defect's chosen labels, against the rules: one line each, none when they fit. */
export function labelProblems(chosen: readonly string[], rules: LabelRules): string[] {
  const out: string[] = [];
  const known = new Set([...rules.groups.flatMap((g) => g.labels.map((l) => l.name)), ...rules.loose.map((l) => l.name)]);
  for (const name of chosen) if (!known.has(name)) out.push(`\`${name}\` isn't a label you can choose.`);
  for (const g of rules.groups) {
    const picked = chosen.filter((c) => g.labels.some((l) => l.name === c));
    if (g.single && picked.length > 1) out.push(`${g.name} takes at most one label; it has ${picked.map((p) => `\`${p}\``).join(", ")}.`);
    if (g.required && !picked.length) out.push(`${g.name} needs one label.`);
  }
  return out;
}

# HTML Report Format

One self-contained HTML file. Tailwind and Mermaid from CDNs; everything else static.

## Scaffold

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Refactor review for {{repo name}}</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <script type="module">
      import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
      mermaid.initialize({ startOnLoad: true, theme: "neutral", securityLevel: "loose" });
    </script>
  </head>
  <body class="bg-stone-50 text-slate-900 font-sans">
    <main class="max-w-5xl mx-auto px-6 py-12 space-y-12">
      <header>...</header>
      <section id="hotspots" class="space-y-10">...</section>
      <section id="top-recommendation">...</section>
    </main>
  </body>
</html>
```

## Header

Repo name, date, how hotspots were chosen (user-named area, or churn), and the hotspot count. Then straight into the cards.

## Hotspot card

One `<article>` per hotspot:

- **Title**: names the hotspot and the refactor (e.g. "Invoice totals: move pricing onto LineItem").
- **Badge row**: recommendation strength (`Strong` = emerald, `Worth exploring` = amber, `Speculative` = slate), plus one tag per smell found.
- **Files**: monospaced list, `font-mono text-sm`.
- **Smells**: per smell, its name, the file and line range, and a before/after snippet pair side by side. Snippets ≤10 lines each, trimmed to the lines that show the smell; mark the offending lines with a red-tinted background (`bg-red-50`) and the changed lines in the after-snippet with emerald (`bg-emerald-50`). Snippets in `<pre class="font-mono text-xs">`.
- **Problem**: one sentence. What hurts.
- **Fix**: one sentence, naming the Fowler refactoring(s).
- **Deepening follow-up** (only when friction survives the smell fix): an indigo-tinted box with one sentence in `/codebase-design` vocabulary and one Mermaid before/after diagram (`flowchart` for call/dependency shape).
- **ADR or standards note** (only if relevant): one line in an amber-tinted box.

If a snippet needs a paragraph to be understood, pick a better snippet.

## Top recommendation

One larger card: hotspot name, one sentence on why it comes first, anchor link to its card.

## Style

- Editorial, generous whitespace; `font-serif` headings pair well with stone/slate.
- One accent (emerald or indigo), red for smells, amber for warnings.
- Prose is plain and sparse: bullets over sentences, sentences over paragraphs.

---
name: factory-capture
description: Take screenshots and videos of Bunny in a factory run, from the Playwright browser or by recording the screen, and check each one. Use whenever a run captures the UI as evidence.
---

Every capture lands in the evidence directory, named for what it shows; the task says how. Videos are `.mp4`. Run the scripts named here by their path, `~/.claude/skills/factory-capture/scripts/<script>`.

## Screenshot

Wait for the page to settle (no spinner, nothing still saving), then `browser_take_screenshot` with a `filename`. Capture the whole state the point is about, such as the card and the totals, not one input.

## Video of a flow you drive in the Playwright browser

Go to the state just before the first step, `browser_start_video` with `size: { width: 1440, height: 900 }`, the browser's viewport (left out, the video is shrunk to 800 px wide and small text blurs), and `cursor: true`, so the viewer sees where each click lands. Do the steps at a human pace with a subtitle on each (below), wait until the result is on screen, hold a second, then `browser_stop_video`. Keep it under a minute: only the steps that show the point. Then turn the `.webm` it wrote into the evidence file:

```sh
~/.claude/skills/factory-capture/scripts/finish-video <the .webm> <evidence dir>/<name>.mp4
```

### Subtitles

The video has no sound, so a subtitle bar on the page says what is happening and what to watch. Before each step, set it with `browser_evaluate`:

```js
() => {
  let el = document.getElementById("factory-subtitle");
  if (!el) {
    el = document.createElement("div");
    el.id = "factory-subtitle";
    el.setAttribute("aria-hidden", "true");
    Object.assign(el.style, {
      position: "fixed", left: "50%", bottom: "12px", transform: "translateX(-50%)",
      zIndex: "2147483647", pointerEvents: "none", maxWidth: "80vw", textAlign: "center",
      background: "rgba(0,0,0,.8)", color: "#fff", font: "600 15px/1.3 system-ui, sans-serif",
      padding: "6px 12px", borderRadius: "6px",
    });
    document.body.appendChild(el);
  }
  el.textContent = "Double-click Create: watch the invoice count";
}
```

- One line, about 10 words at most: the action, then what to watch, such as "Submit with empty email: watch for an error". When several users act in turn, start with who acts: "Marco approves: Dana still pending".
- The last subtitle states the result, such as "Bug: two invoices created", and stays on screen for the final hold.
- A full page load removes the bar, and a loading page has nothing to show. Set the next subtitle just before you navigate, and again as soon as the new page loads.
- The subtitle's text is on the page, so a `text=` locator for a button the subtitle names matches the subtitle too. Find elements by role or by snapshot ref.
- If the bar would cover what the video is about, move it to the top: `top: "12px"` in place of `bottom`.

## Video of anything else: a Cucumber scenario, a script's browser

Record the screen. The browser runs headed on the virtual display: `DISPLAY=$(bunny-stack display)`, with `--window-position=0,0 --window-size=1920,1080`.

- **Cucumber:** `film.rb` records each scenario on its own and puts pass or fail in the name. Run one scenario per call, under a timeout, so one hung browser fails only its own scenario:

  ```sh
  FILM_DIR=/tmp/film timeout 600 bunny-stack cucumber -r ~/.claude/skills/factory-capture/scripts/film.rb features/<file>.feature:<line>
  ```

  It writes `/tmp/film/<scenario>-passed.mp4` or `-FAILED.mp4`; `finish-video` each into the evidence directory.
- **Anything else:** `record-screen start /tmp/<name>.mp4` before the first step, `record-screen stop` after the last (it holds the final state 1.5 s), then `finish-video` it.

## Check each capture right away

- **Screenshot:** look at it with the Read tool.
- **Video:** `finish-video` prints a contact sheet, 16 timestamped frames; look at it with the Read tool. To see how a video ends, such as where a scenario hung, look at `contact-sheet <video> --tail 20`.

An empty file, a blank page, a login page or a spinner where the result should be is not evidence: capture it again, or, when the app really shows that, report it as what you saw.

**Done when** every capture is a non-empty file in the evidence directory, under a name that says what it shows, and you have looked at it and it shows that.

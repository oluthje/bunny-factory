---
name: factory-capture
description: Take screenshots and videos of Bunny in a factory run, from the Playwright browser or by recording the screen, and check each one. Use whenever a run captures the UI as evidence.
---

Every capture lands in the evidence directory, named for what it shows; the task says how. Videos are `.mp4`. Run the scripts named here by their path, `~/.claude/skills/factory-capture/scripts/<script>`.

## Screenshot

Wait for the page to settle (no spinner, nothing still saving), then `browser_take_screenshot` with a `filename`. Capture the whole state the point is about, such as the card and the totals, not one input.

## Video of a flow you drive in the Playwright browser

Go to the state just before the first step, `browser_start_video`, do the steps at a human pace, wait until the result is on screen, hold a second, then `browser_stop_video`. Keep it under a minute: only the steps that show the point. Then turn the `.webm` it wrote into the evidence file:

```sh
~/.claude/skills/factory-capture/scripts/finish-video <the .webm> <evidence dir>/<name>.mp4
```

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

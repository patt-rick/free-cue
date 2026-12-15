# FreeCue

A free, open-source stage timer for presenters, stage managers and AV crews. Build a cue list of timers, run the show from the desktop or any browser on the network, and send the timer to a stage screen, a floating presenter window, browsers, OBS/vMix and NDI.

Phase 1 covers timers and outputs. The full plan is in `docs/superpowers/specs/2026-12-15-freecue-phase1-design.md`.

## Features

- **Seven row types:** Countdown, Count up, End time (counts down to a time of day), Stopwatch, Clock, Text heading and Spacer.
- **Alerts:** Alert 1 (orange) and Alert 2 (red), with the whole screen changing colour.
- **At zero:** Hold, Overtime (+0:09), Repeat, Start next (no drift between rows) or Stop.
- **Live controls:**
  - Start, Stop, Pause/Resume, Restart and Set next.
  - ±1 minute.
  - Blackout (Hide) and Clock mode.
  - A message for the presenter, as a top bar or full screen.
- **Cue list:**
  - Spreadsheet-style editing: double-click a cell, drag to reorder, right-click menu.
  - Undo and redo, and keyboard shortcuts.
  - Auto schedule with planned start and end times.
  - Several lists as tabs.
- **Outputs:**
  - **Fullscreen** on any monitor.
  - **Presenter:** an always-on-top window that never takes focus from PowerPoint or Keynote, with 10–50 minute presets.
  - **Preview**.
  - **NDI:** 1920×1080 at 30 fps, optionally with transparency.
  - **Browser displays:** any phone, tablet, TV or OBS/vMix browser source, shared with a link or QR code.
- **Remote control:** a second operator can control the show from any browser on the network. An optional 4-digit PIN locks this down.
- **Display styling:** colours per state, font, sizes, which elements show, logo and background image, with a live preview.
- **Saving:** autosaves continuously, and a running timer survives a restart. Lists import and export as JSON, and export as CSV.
- **No accounts, no activation, no internet needed.**

## Use it

1. Install and start FreeCue.
2. Press **Alt+1** to add a countdown. Double-click a cell to edit it, or use the pencil to open the full editor.
3. Press **Space** to start the cued timer.
4. Open outputs from the bar at the bottom: **Presenter**, **Preview**, **Fullscreen** (pick the monitor on the right) and **NDI**.
5. Click the **share** icon (top right) for the display and control links and QR codes.

Keyboard: Space start · Shift+Space pause · Alt+R restart · Ctrl+Enter stop · Ctrl+B hide · Ctrl+Z / Ctrl+Y undo/redo · Del delete · Alt+1…7 new row · F2 edit · Alt+click set next.

If phones or other computers can't connect, allow FreeCue through Windows Defender Firewall for private networks.

## Develop

Requires Node 22+ and, for the NDI module, the Visual Studio C++ build tools.

```bash
npm install
npm run dev          # Electron with hot reload
npm run build        # bundle main, preload and web app into out/
npm start            # run the built app
npm test             # unit, server and UI tests (Vitest)
npm run e2e          # browser end-to-end smoke test (needs: npx playwright install chromium-headless-shell)
npm run serve        # engine + web app without Electron, on port 4490
npm run dist         # Windows installer in dist/
```

Architecture: a pure TypeScript engine (`src/engine`) runs in Electron's main process and owns all state. A Fastify + Socket.IO server (`src/server`, port 4410) serves one React app (`src/web`) whose routes are the control screen, the display and the presenter view. Every window and every browser is a client of that server. Screens compute the countdown locally from the run's start anchor and a synced server clock, so displays stay smooth and in step.

## NDI

NDI output uses [`@stagetimerio/grandiose`](https://github.com/stagetimerio/grandiose) (Apache-2.0), which bundles the NDI runtime. NDI® is a registered trademark of Vizrt NDI AB. If the module isn't available, the NDI button is disabled and everything else works.

## Licence

MIT. See `LICENSE`.

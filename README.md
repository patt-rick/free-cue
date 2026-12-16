# FreeCue

A free, open-source stage timer for presenters, stage managers and AV crews. Build a cue list of timers, run the show from the desktop or any browser on the network, and send the timer to a stage screen, a floating presenter window, browsers, OBS/vMix and NDI.

Phase 1 covers timers and outputs; Phase 2 adds control and integrations. The designs are in `docs/superpowers/specs/`.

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
- **Force start:** a row can start itself at a time of day.
- **Speed:** each row has a speed (10–150%), and the running timer can be slowed down or sped up live in 5% steps.
- **Message presets and history:** save the messages you use often and show recent ones again in one click.
- **Show report:** compare planned and actual start and run times for every row, and export them as CSV.
- **Import:** paste cells from Excel or Google Sheets, or open an .xlsx, CSV or TSV file. You map the columns and preview the rows before anything changes.
- **Sound cues:** built-in sounds for start, Alert 1, Alert 2 and zero. They play on the operator computer and on browser displays.
- **Integrations:** OSC in and out, CueTimer-compatible TCP commands, an HTTP API and a Bitfocus Companion module (see below).
- **No accounts, no activation, no internet needed.**

## Use it

1. Install and start FreeCue.
2. Press **Alt+1** to add a countdown. Double-click a cell to edit it, or use the pencil to open the full editor.
3. Press **Space** to start the cued timer.
4. Open outputs from the bar at the bottom: **Presenter**, **Preview**, **Fullscreen** (pick the monitor on the right) and **NDI**.
5. Click the **share** icon (top right) for the display and control links and QR codes.

Keyboard: Space start · Shift+Space pause · Alt+R restart · Ctrl+Enter stop · Ctrl+B hide · Ctrl+Z / Ctrl+Y undo/redo · Del delete · Alt+1…7 new row · F2 edit · Alt+click set next.

If phones or other computers can't connect, allow FreeCue through Windows Defender Firewall for private networks.

### Updates

FreeCue checks GitHub for a new version a few seconds after it starts and every 6 hours, and downloads it in the background. It never installs an update by itself, so a show is never interrupted. When an update is ready, a blue bar offers **Restart to update**. FreeCue asks first, warns if a timer is running, then closes, installs and opens again. The running timer keeps counting; reopen the fullscreen, presenter and NDI outputs afterwards (browser displays reconnect by themselves). Turn automatic checks off, or check by hand, in **Preferences → General → Updates**.

Versions 0.2.1 and older have no updater: install 0.2.2 once by hand, and later versions come by themselves.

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
npm run dist         # Windows installer in dist/ (never publishes)
npm run release      # build and publish a GitHub release the auto-updater reads (gh CLI; bump the version first)
```

Architecture: a pure TypeScript engine (`src/engine`) runs in Electron's main process and owns all state. A Fastify + Socket.IO server (`src/server`, port 4410) serves one React app (`src/web`) whose routes are the control screen, the display and the presenter view. Every window and every browser is a client of that server. Screens compute the countdown locally from the run's start anchor and a synced server clock, so displays stay smooth and in step.

## Integrations

All integrations are off until you turn them on in **Options → Preferences → Integrations**. They act on the **active list**, which is the tab selected in the desktop app. A TCP `select_list#<id>$` command, or an HTTP request that names a list, can also choose the list.

### OSC (UDP, default port 4779)

Each address is listed with what it does and the arguments it takes:
- `/global/fire`: start the cued timer (CueTimer-compatible).
- `/global/cue`: stop and cue the next timer (CueTimer-compatible).
- `/global/pause`: pause or resume (CueTimer-compatible).
- `/global/restart`: restart (CueTimer-compatible).
- `/timer/fire`: start a row. Argument: its cue label (or id), as a string.
- `/timer/cue`: cue a row. Argument: its cue label (or id), as a string.
- `/freecue/start`, `/freecue/stop`, `/freecue/pause`, `/freecue/resume`, `/freecue/restart`: transport.
- `/freecue/next`: move the cue down, or up with `-1`.
- `/freecue/adjust`: add or remove minutes. Argument: minutes, as an int or float; negative removes time.
- `/freecue/speed`: change speed. Argument: a percent delta, such as `5` or `-5`.
- `/freecue/hide`, `/freecue/clock`: toggle these, or set them with an argument of `0` or `1`.
- `/freecue/message`: show a message. Argument: the text, as a string.
- `/freecue/message/show`: show or hide the message. Argument: `0` or `1`.
- `/freecue/list/<listId>/…`: any of the above, aimed at a specific list.

**OSC out:** add targets (host and port). FreeCue then sends `/freecue/event/start|pause|resume|stop|alert1|alert2|zero|overtime`, each with the list name, cue, name and seconds remaining. You can change each address.

### TCP (default port 31601, CueTimer's legacy protocol)

Commands are ASCII, end with `$`, and take an optional argument after `#`:
- **Transport:** `FireNext$`, `CueNext$`, `CueCurrent$`, `Pause$`, `Restart$`.
- **Display:** `Blackout$`, `Message$`, `Clock$`.
- **Time and speed:** `AddMinute$`, `SubMinute$`, `AddXMinutes#5$`, `SubXMinutes#5$`, `AddSpeed$`, `SubSpeed$`, `SetDuration#00:10:00$`.
- **Cue:** `MoveNextUp$`, `MoveNextDown$`, `FireTimerWithID#Q1$`, `CueTimerWithID#Q1$`.
- **Lists:** `select_list#<listId>$`, `ActivateNextList$`, `ActivatePreviousList$`.
- **Outputs:** `Fullscreen$`, `Preview$`, `Presenter$`, `NDI$`.

Connected clients receive one JSON state line per change, at most 5 per second, with a heartbeat every second. `Subscribe$` and `Unsubscribe$` turn this on and off.

### HTTP API (on the main port, default 4410)

Turn it on and copy the key. Every request needs `Authorization: Bearer <key>`:

```
GET  /api/v1/status            lists, active list, open outputs
GET  /api/v1/state             compact state of the active list
GET  /api/v1/lists/<id>        a list plus its compact state
GET  /api/v1/lists/<id>/log    show log and planned-vs-actual report
POST /api/v1/command           {"listId"?: "...", "cmd": {"type": "start"}}  (same commands the app uses)
GET  /api/v1/do/<action>?key=… start, stop, pause, resume, restart, hide, clock, plus1, minus1, next, previous, faster, slower
```

The `/do/` routes accept `?key=`, so a Stream Deck "Website" button or any simple HTTP trigger can call them.

### Bitfocus Companion

The `companion-module/` folder holds a Companion module with actions, feedbacks, variables and presets. Its README explains how to load it. It needs the HTTP API to be turned on.

### Security

- OSC and TCP have no authentication; anyone on the network who can reach those ports can control the show. Turn them on only on trusted networks. Each listener can be limited to certain IP addresses.
- The HTTP API is protected by its key.
- The control PIN protects only the browser control page.

## NDI

NDI output uses [`@stagetimerio/grandiose`](https://github.com/stagetimerio/grandiose) (Apache-2.0), which bundles the NDI runtime. NDI® is a registered trademark of Vizrt NDI AB. If the module isn't available, the NDI button is disabled and everything else works.

## Licence

MIT. See `LICENSE`.

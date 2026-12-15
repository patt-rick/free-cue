# FreeCue Phase 1 design: timers and outputs

Date: 2026-12-15. Status: approved by the owner ("go with A", "just build it"). Where this spec and the plan differ, the "Amendments from the Opus plan review" section in `docs/superpowers/plans/2026-12-15-freecue-phase1.md` wins.
Background research: `reports/CueTimer features and competitors.md`. UI reference: `research_notes/CueTimer features and competitors/ui_walkthrough.md` and its `ui/` screenshots.

## Goal

FreeCue is a free, open-source (MIT) stage timer for Windows that does what CueTimer 5's core does. An operator builds a cue list of timers, runs them live, and sends the timer to a stage screen (fullscreen), a floating presenter window, a preview, any browser on the LAN, and NDI. Other devices on the LAN can also control the show.

## Phase 1 scope

In:
- **Seven row types:** Countdown, Count Up, End Time (counts down to a time of day), Stopwatch, Clock, Text (a heading row; GO skips it), Spacer.
- **Alerts:** Alert 1 and Alert 2 thresholds, measured as time remaining, on Countdown, Count Up and End Time.
- **End actions:** Overtime, Hold, Repeat (Countdown and Count Up only), Start Next (drift-free), Stop.
- **Controls:** Start (GO), Stop, Pause/Resume, Restart, Set Next, ±1 min on the running timer, Hide (blackout), Clock mode.
- **Cue list editing:** a spreadsheet-style grid with inline cell editing, a New/Edit Timer dialog, a right-click menu (edit, duplicate, delete, move up/down, set next, insert row of a type), drag to reorder, multi-row delete, undo/redo, and keyboard shortcuts.
- **Auto Schedule:** planned start and end times chained down the list.
- **Multiple lists as tabs:** each list has its own state, message and outputs.
- **One message per list:** Show/Clear, shown as a top bar or full screen.
- **Display styling, essentials:** see the Styling section.
- **Outputs:** Fullscreen (choose a monitor), Presenter (always on top, never takes focus), Preview, LAN browser Display and Control pages with URL and QR code, an optional 4-digit PIN for control, and NDI (one stream per list).
- **Persistence:** autosave to JSON. Import and export a list as JSON. Export CSV.
- **Platform:** a Windows installer (NSIS) built with electron-builder. The code must not block macOS or Linux builds later.

Out (later phases): Force Start, Speed %, OSC/TCP/HTTP API, Companion module, Stream Deck, MIDI/timecode, preset messages and message history, planned-vs-actual report, spreadsheet/xlsx import, the AI import prompt, per-element position and animation editor, Blackmagic/DeckLink, sound cues, cloud or relay, mDNS discovery, macOS/Linux packaging, auto-update, multitimer views, PowerPoint slide info.

## Architecture (approach A)

```
Electron main process
 ├─ engine/  pure TS: state, commands, timing, schedule, persistence   (no Electron/HTTP imports)
 ├─ server/  Fastify (static web app + REST health) + Socket.IO on one port (default 4410, 0.0.0.0)
 ├─ windows/ BrowserWindow management: control, fullscreen, presenter, preview, ndi-offscreen
 └─ ndi/     optional NDI sender fed by an offscreen BrowserWindow's paint events
Web app (Vite + React + TS), one bundle, hash routes:
   #/control?list=<id>   operator UI (desktop window and remote browsers)
   #/display?list=<id>   stage display (fullscreen, preview, LAN, NDI source)
   #/presenter?list=<id> compact presenter timer with controls
```

- Desktop windows load `http://127.0.0.1:<port>/...`. Remote devices load `http://<lan-ip>:<port>/...`. All screens are the same code.
- There is one source of truth: the engine in main. Clients send commands over Socket.IO, and the engine broadcasts state snapshots to the room for each list.
- **Shared timing math:** `shared/` holds the types and the pure timing functions. Both the engine and the web app import it, so each screen computes the countdown locally, every animation frame, from the anchor in the state. Only state changes cross the network, not ticks.
- **Clock sync:** every client measures its offset from the server clock with a ping exchange, using the median of 5 samples on connect and every 30 s. Screens therefore show the same second to within about 50 ms on a LAN.

## Engine

### Data model (in `shared/types.ts`)

```ts
type RowType = 'countdown'|'countup'|'endtime'|'stopwatch'|'clock'|'text'|'spacer'
type EndAction = 'overtime'|'hold'|'repeat'|'startNext'|'stop'
interface Row { id: string; cue: string; name: string; type: RowType;
  durationMs: number; endTime: string|null /* "HH:MM:SS" for endtime rows */;
  alert1Ms: number|null; alert2Ms: number|null; endAction: EndAction; notes: string }
interface Run { rowId: string; startedAt: number /* server epoch ms */;
  pausedAt: number|null; accumulatedPauseMs: number; adjustMs: number;
  scheduledEndAt?: number /* endtime rows */ }
interface ListState { id: string; name: string; rows: Row[]; autoSchedule: boolean;
  scheduleStart: string|null /* "HH:MM:SS" */; nextRowId: string|null; run: Run|null;
  message: { text: string; visible: boolean; mode: 'bar'|'full' };
  hidden: boolean; clockMode: boolean; style: DisplayStyle; rev: number }
interface ShowState { lists: ListState[]; settings: AppSettings }
```

### Timing (`shared/timing.ts`, pure)

`computeTimer(row, run, now) → { elapsedMs, remainingMs, signedDisplayMs, phase: 'idle'|'running'|'paused'|'ended', state: 'normal'|'alert1'|'alert2'|'overtime'|'paused'|'idle', progress: 0..1 }`

- `effectiveElapsed = (pausedAt ?? now) - startedAt - accumulatedPauseMs + adjustMs`. +1 min means `adjustMs -= 60000` on a countdown (more time left), and the opposite on a count-up.
- **Countdown:** `remaining = duration - elapsed`.
- **Count Up:** shows elapsed. "Remaining" is `duration - elapsed`, used for the alerts and the end action.
- **End Time:** `remaining = scheduledEndAt - now (+ adjust)`. `scheduledEndAt` is the next occurrence of `endTime`, resolved when the row starts.
- **Stopwatch:** shows elapsed. No end, no alerts.
- **Clock:** shows the time of day. Never "ends".
- **Text and Spacer:** cannot run. GO skips them.
- **State:** `paused` overrides everything else. Otherwise `overtime` if remaining < 0 (or ≤ 0 once ended with the overtime action); else `alert2` if remaining ≤ alert2; else `alert1` if remaining ≤ alert1; else `normal`.
- **Progress:** `clamp(elapsed / duration)` for duration-based types. End Time uses `(now - startedAt)/(scheduledEndAt - startedAt)`.

### End actions (engine tick, every 100 ms, only while a run exists and is not paused)

When remaining crosses 0 for the first time:
- **overtime:** keep running. The display shows `+` and the overtime state.
- **hold:** freeze at 0. Implemented by setting `pausedAt` to the exact end instant, with the phase `ended`, which displays as the alert2 or overtime colour with 0:00 and no "+".
- **repeat:** `startedAt += duration` (count up and countdown only). Any other type falls back to hold.
- **startNext:** start the next runnable row with `startedAt = exactEndInstant`, so there is no drift. If no next row exists, hold.
- **stop:** clear the run and set `nextRowId` to the next runnable row.

### Commands (`engine/commands.ts`)

The full set is `start{rowId?}`, `stop`, `pause`, `resume`, `restart`, `setNext{rowId}`, `adjust{ms}`, `addRow{type,afterId?,fields?}`, `updateRow{id,patch}`, `deleteRows{ids}`, `moveRow{id,toIndex}`, `duplicateRow{id}`, `setMessage{text}`, `showMessage{visible}`, `setMessageMode`, `toggleHidden`, `toggleClock`, `setAutoSchedule`, `setScheduleStart`, `setStyle{patch}`, `addList`, `renameList`, `removeList`, `undo`, `redo`, `importList{json}`.

- Each command is validated with zod. An invalid command returns `{ok:false,error}` and leaves the state unchanged.
- Edit commands push the previous rows onto the list's undo stack (capped at 100). Transport commands are not undoable.
- Every accepted command bumps `rev` and emits `list:state`.
- `start` with no rowId starts `nextRowId`, or else the first runnable row. When a row starts, `nextRowId` becomes the following runnable row (the "cued" row).

### Auto Schedule (`shared/schedule.ts`, pure)

`plan(rows, scheduleStart, now) → Map<rowId,{start:number,end:number}|null>`

- The chain starts at `scheduleStart`, or at now if that is unset.
- A Countdown or Count Up row runs from start to start + duration.
- An End Time row is an anchor: its end is fixed at `endTime`, and the next row starts there.
- Stopwatch, Clock and Spacer rows break the chain, and the row after a break starts at its own anchor or at "now".
- Text rows pass the chain through unchanged.
- The control grid shows the Start and End columns from the plan when `autoSchedule` is on.

### Persistence (`engine/store.ts`)

- **Files:** `%APPDATA%/FreeCue/show.json` holds the lists and settings.
- **Writes:** debounced to 500 ms and atomic (write `show.json.tmp`, then rename).
- **On load:**
  - A running `run` resumes from its anchor.
  - A file that fails to parse is renamed `show.corrupt-<ts>.json` and a fresh show starts.
- **Export/import:** a single list as `.freecue.json`. The schema has a `version: 1` field.

## Server and network (`server/`)

- **Startup:** Fastify serves the built web app (`dist/web`). Socket.IO is on the same HTTP server. It binds `0.0.0.0` on port 4410; if that is busy it tries 4411 to 4419, and the chosen port shows in the UI.
- **Socket protocol:**

  | Direction | Event | Behaviour |
  |---|---|---|
  | client to server | `hello` `{role:'control'\|'display'\|'presenter', listId, pin?}` | joins room `list:<id>`; returns the list state and the list of lists (`show:lists`) |
  | client to server | `cmd` `{listId, type, payload}` | acknowledged with `{ok, error?}` |
  | client to server | `ping` `{t0}` | answered with `pong` `{t0, server}` |
  | server to client | `list:state` | full ListState on every change (lists are small, so no diffs) |
  | server to client | `show:lists` | `[{id,name}]` |
  | server to client | `settings` | |

- **Access control:**
  - Display roles never need a PIN.
  - Control and presenter roles from a non-loopback address need the PIN when `settings.controlPin` is set. Without the PIN they are refused with `{error:'pin'}`, and the client shows a PIN prompt.
  - Loopback (the desktop windows) is always allowed.
  - Wrong PINs are rate-limited to 5 per minute per IP.
- **Share info:** `GET /api/share` returns the LAN IPv4 addresses (non-internal) and the port. The control UI builds the Display and Control URLs and renders QR codes client-side with the `qrcode` package.

## Windows and outputs (`windows/`)

- **Control window:** the main window, 1400×860 and resizable, loading `#/control?list=<first>`. Closing it quits the app, after asking for confirmation if a timer is running.
- **Fullscreen:** one per app. It goes on the monitor picked in the output bar (default: the first non-primary display, otherwise primary). It is frameless and fullscreen, and loads `#/display?list=<current>&output=fullscreen`. Toggled from the output bar. Esc with the window focused closes it.
- **Presenter:**
  - **Window:** frameless, `alwaysOnTop('screen-saver')`, `focusable: false` (so it never takes keyboard focus from PowerPoint), and resizable.
  - **Content:** a timer panel. Hovering reveals a controls strip with 10/20/30/40/50 preset buttons (each sets the duration on the current/next countdown row and starts it), Start, Stop, Pause and ±1 min.
  - **Moving it:** a drag handle area in the controls strip.
- **Preview:** a normal resizable window, 480×270, that mirrors `#/display`.
- **NDI:**
  - **Sender:** an offscreen BrowserWindow, 1920×1080, `webPreferences.offscreen: true`, `transparent` background, loading `#/display?output=ndi`. Its `paint` event yields a BGRA bitmap that is passed to the NDI sender named `FreeCue - <list name>`, at 30 fps (setFrameRate 30).
  - **Library:** loaded through a thin adapter (`ndi/sender.ts`) that wraps a native module, `grandiose` or a maintained fork, chosen in the plan after a spike.
  - **Failure handling:** if the module or the NDI runtime is missing, the NDI button is disabled and shows a tooltip explaining why. The rest of the app is unaffected.
  - **Transparency:** the display draws on a transparent background when `output=ndi` and `style.ndiAlpha` is on.
- **Output bar** (bottom of the control UI, desktop only): list tabs, then output toggles for Presenter, Preview, Fullscreen and NDI, then Share (a URL and QR panel with LAN Display and LAN Control), then a Fullscreen monitor picker. Toggle buttons show their state, and their actions go through IPC from the preload bridge, which exposes `window.freecue.outputs` and exists only when running inside Electron. Remote browsers don't see the output bar.

## Web app screens (`web/`)

### Control (`#/control`)

The layout follows CueTimer 5, matched against the screenshots, with a cleaner look:

1. **Menu bar:** File (New List, Import list…, Export list JSON…, Export CSV…), Edit (Undo, Redo), New Timer (seven types, Alt+1–7), Options (Auto Schedule toggle, Schedule start…, Preferences…). On the right: a connection dot, the list name, Share, and a theme toggle.
2. **Command bar** (grouped ribbon):
   - CONTROLS: Start, Stop, Pause/Resume, Restart, Set Next.
   - The main timer tile: the name, big digits and a progress bar, coloured by state. Beside it, "Ends HH:MM:SS" and the time of day.
   - CHANGE DURATION: +1 min, −1 min.
   - DISPLAY: Hide, Clock.
   - MESSAGE: Edit, which opens the message bar, and Show, which turns yellow when the message is live.
3. **Message bar:** a textarea with Enter to save and Shift+Enter for a newline, Show, Clear, and a Bar/Full mode toggle.
4. **Cue grid:**
   - **Columns:** a drag handle, edit, Cue, Name, Start, Duration, End, Counter, Type, Alert1, Alert2, End Action.
   - **Row colours:** the running row is red-orange with white bold text, the cued row is pale green, the selected row has a blue outline, and N/A cells are hatched.
   - **Editing:** double-click or Enter edits a cell inline. Duration and alert cells take `h:mm:ss`, `mm:ss` or plain minutes. Type and End Action are selects.
   - **Other:** a right-click context menu, and an empty state that says "Click here to add a timer".
5. **Output bar:** desktop only, as described above.

**Keyboard shortcuts:**
- **Transport:** Space starts the next row (GO), Shift+Space pauses/resumes, Alt+R restarts, Ctrl+Enter stops.
- **Display:** Ctrl+B toggles Hide.
- **Edit:** Ctrl+Z/Y undo/redo, Del deletes the selected rows, Alt+1–7 adds a row of that type, F2 or Enter opens the edit dialog.
- **Grid:** the arrow keys move the selection.
- **Scope:** shortcuts are ignored while a text input has focus, apart from Esc.

**Remote control page:** the same screen without the output bar. A PIN prompt appears if one is required.

### Display (`#/display`)

- **Layout:** black background, clock top-left, message top-right (or full screen), giant digits centred, the name below, and the progress bar along the bottom. The logo and background image are optional.
- **Digit format:** `m:ss` under an hour and `h:mm:ss` from an hour up. Leading zeros are hidden. Overtime gets a `+` prefix. Clock rows show `HH:MM` (24-hour by default).
- **Scaling:** digits scale to the viewport using `vmin`-based sizing, so any screen works.
- **States:**
  - **Idle:** grey digits.
  - **Normal:** white digits.
  - **Alert 1:** the whole background turns orange, `#FF8C00`.
  - **Alert 2 and Overtime:** a red `#E8240C` background.
  - **Paused:** black background with grey digits; this overrides the alert colours.
  - **Hidden:** solid black.
  - **Clock mode:** a big time of day.
  - **Text/no run:** shows the cued row's name and duration, greyed.
- **Connection lost:** a small red dot in the corner after 3 s without a server, and the display keeps counting from the last anchor. (This is an improvement on CueTimer.)
- **Mute:** `&sound=off` is accepted and ignored (there is no sound yet).

### Presenter (`#/presenter`)

The same digits and progress bar as the display, compact, plus the hover controls strip.

## Styling, essentials (`ListState.style`, per list)

- **Colours:** Background and digit colours for each state (normal, idle, paused, alert1, alert2, overtime). Defaults are as listed under Display.
- **Font:** one family for the display, chosen from Inter (bundled), Verdana, Arial, Arial Black, Tahoma, Trebuchet MS, Impact, Georgia, Courier New and system mono, with a bold toggle.
- **Visibility toggles:** clock, name, progress bar, message, logo.
- **Sizes:** digit size % (50–150), name size %, clock size %.
- **Progress bar:** direction (drain left-to-right or right-to-left).
- **Clock:** 12/24 h, show seconds.
- **Digits:** show hours always, hide leading zeros.
- **Images:** logo and background image, uploaded via the control UI. Stored in `%APPDATA%/FreeCue/assets/` and served at `/assets/<hash>.<ext>`, with a 10 MB limit and PNG/JPEG/WebP only. The background image has an opacity setting.
- **NDI:** a transparent-background toggle.
- **Editor:** Preferences is a dialog with tabs (General, Colours, Layout, Images, Network). The Colours and Layout tabs show a live preview: an embedded `#/display` iframe sized 16:9. The Network tab has the control PIN and the port, which needs a restart.

## Error handling

- Every command is acknowledged. A failure shows a toast in the control UI with the error text.
- When the socket disconnects, the control UI shows a "Reconnecting…" banner and disables commands. Displays keep counting locally.
- Outputs whose dependencies are missing (NDI) degrade to disabled, with a reason.
- Persistence errors (disk full, permissions) are logged to `%APPDATA%/FreeCue/logs/main.log` (electron-log) and shown as a persistent warning toast.
- If the port is busy after trying 10 ports, a dialog explains this and the app quits.
- Uncaught exceptions in main are logged. A renderer crash reloads that window.

## Testing

- **Unit (Vitest):** timing math for every type, state and end action, including pause/resume, adjust, hold-at-zero, drift-free Start Next, repeat, and an End Time across midnight. Also schedule planning, the command reducer, undo/redo, validation, and the store's atomic save and corrupt-file recovery.
- **Server (Vitest + socket.io-client):** hello and room join, command round trips, PIN enforcement and rate limiting, state broadcast to two clients, ping/pong.
- **UI (Vitest + Testing Library):** cue grid editing, time-input parsing, display state rendering for each state.
- **E2E smoke (Playwright over CDP against the built server, using the workaround in memory):** add rows, start, check the display page turns orange and red, message show, LAN control from a second page.
- **Electron smoke:** launch the packaged app, check the control window loads, toggle Fullscreen/Presenter/Preview (window count changes), and check the NDI button is enabled or disabled as expected.
- **Manual check on this PC:** run a real show with the presenter window over PowerPoint, fullscreen on the second monitor, and an NDI receive in NDI Studio Monitor if available.

## Project layout

```
FreeCue/
  package.json  electron-builder.yml  tsconfig*.json  vite.config.ts  vitest.config.ts
  src/shared/   types.ts timing.ts schedule.ts format.ts protocol.ts
  src/engine/   engine.ts commands.ts store.ts defaults.ts
  src/server/   server.ts auth.ts share.ts assets.ts
  src/main/     main.ts windows.ts ipc.ts preload.ts ndi/sender.ts log.ts
  src/web/      main.tsx router.tsx api/socket.ts api/clock.ts
                screens/Control/* screens/Display/* screens/Presenter/*
                components/* styles/*
  tests/        unit/ server/ ui/ e2e/
```

The build uses electron-vite, or plain Vite for the web app plus tsc/esbuild for main and preload. The plan picks one.

## Later phases (for reference)

- **Phase 2, control and integrations:** Force Start, Speed %, OSC in and out (CueTimer-compatible addresses), a TCP API with CueTimer `$` syntax, an HTTP REST API, a Companion module, preset messages with history, planned-vs-actual report and show log, CSV/xlsx/paste import, sound cues.
- **Phase 3, pro outputs:** DeckLink, multitimer, a per-element layout editor with animations, a PowerPoint slide-info helper, mDNS discovery, a relay for off-LAN viewing, macOS/Linux packaging, auto-update.

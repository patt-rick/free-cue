# FreeCue Phase 2 design: control and integrations

Date: 2026-12-16. Status: the scope was approved in the Phase 1 spec ("Later phases"). The owner said "start phase 2" and wants it built end to end without check-ins.
Builds on `docs/superpowers/specs/2026-12-15-freecue-phase1-design.md` and the Phase 1 plan amendments.

## Goal

Make FreeCue controllable and reportable like a professional show-control tool:
- rows can start themselves at a time of day;
- timers can run faster or slower;
- the show can be driven from QLab, Stream Deck/Companion, scripts and other tools (OSC, TCP, HTTP);
- the operator gets message presets and a planned-versus-actual report;
- rundowns import from spreadsheets;
- sound cues mark the key moments.

## Scope

1. **Force Start.** Any runnable row can be given a time of day at which it starts itself.
2. **Speed %.** Each row has a speed (10–150%). The running timer's speed can be changed live in ±5% steps.
3. **OSC in and out.**
   - **In:** a UDP listener, default port 4779. It accepts CueTimer's addresses plus a `/freecue/...` namespace.
   - **Out:** configurable targets, with a message per event.
4. **TCP API.** CueTimer's legacy ASCII protocol (`Command$`, `Command#arg$`) on TCP, default port 31601, plus a JSON state push.
5. **HTTP REST API.** `/api/v1/...` on the existing server, protected by an API key.
6. **Companion module.** A Bitfocus Companion module (`companion-module/`) that uses the HTTP API for actions and Socket.IO for state.
7. **Messages.** Up to 50 saved presets per list, plus a history of the last 20 messages shown.
8. **Show log and report.** Every transport event is recorded. A report dialog compares planned and actual times per row and exports to CSV.
9. **Import.** Paste from a spreadsheet, or open CSV/TSV/xlsx. Columns are mapped with a preview, and rows are appended or replace the list.
10. **Sound cues.** Built-in synthesized sounds on Start, Alert 1, Alert 2 and End, chosen per list. They play on the operator computer and on browser displays.

Out (Phase 3): DeckLink, multitimer views, a per-element layout editor with animations, PowerPoint slide info, mDNS discovery, off-LAN relay, macOS/Linux packaging, auto-update, MIDI and timecode.

## Shared concept: the active list

Integrations (OSC, TCP, HTTP without a list id, Companion) act on the **active list**.
- `settings.activeListId` is set whenever the desktop control window switches tabs. It is sent as `setSettings`, which only the desktop may do.
- It falls back to the first list.
- Commands may also name a list explicitly:
  - HTTP: `/api/v1/lists/:id/...`
  - OSC: `/freecue/list/<id>/<command>`
  - TCP: `select_list#<id>$`, which changes the active list.

## 1. Force Start

**Row fields:**
- `forceStart: boolean`, default false.
- `startTime: "HH:MM:SS" | null`.

**Engine tick, per list:**
1. For each runnable row with `forceStart` set, compute `at = resolveEndTime(startTime, now, offset)`. This is the nearest occurrence within ±12 h.
2. The row fires when all of these hold:
   - `at <= now`;
   - `now - at < 60 s`;
   - `list.forceFired[rowId] !== at`. This guards against firing twice for the same occurrence.
3. Firing starts the row with `startedAt = at`, so a tick that runs late does not make it drift, and records `forceFired[rowId] = at`.

**Other rules:**
- Force Start overrides whatever is running, which matches CueTimer.
- The grid's Start column shows the time with a "⏰" marker for force-start rows.
- Auto Schedule treats a force-start row as an anchor: its start is fixed at `startTime`.

## 2. Speed

**Data:**
- `Row.speed`: integer 10–150, default 100.
- `Run` gains `speed: number` (default 100) and `baseMs: number` (default 0, the counter time already consumed before the current speed segment).

**Counter elapsed:**
`elapsed = baseMs + ((pausedAt ?? now) - startedAt - accumulatedPauseMs) * speed / 100 + adjustMs`

Runs saved by Phase 1 load with `speed 100` and `baseMs 0`, which gives the same result as before.

**When the speed changes:**
- Rebase the run: `baseMs = elapsed - adjustMs` at that moment, then `startedAt = now`, `accumulatedPauseMs = 0`, and `speed = new`. If the run is paused, also set `pausedAt = now`.
- Commands:
  - `setSpeed {percent}` sets the speed.
  - `adjustSpeed {delta}` adds ±5, clamped to 10–150.
- End Time and Clock rows ignore speed (it returns the error `not adjustable`).

**Other formulas:**
- `endsAt` for duration types = `now + remaining * 100 / speed` (real time). When running at normal speed this equals the Phase 1 formula.
- The end action fires at the exact real instant. `tickList` converts counter overrun back to real time: `endAt = now + remainingMs * 100 / speed`.

**Display:**
- The control timer tile shows the speed when it isn't 100%.
- The grid has a Speed column.

## 3. OSC

**Codec:** a small OSC 1.0 encoder/decoder in `src/integrations/osc/codec.ts`, with no dependency.
- Argument types: `i f s b T F N`.
- Bundles are decoded recursively.

**In:** UDP on `settings.osc.inPort` (default 4779), bound to `0.0.0.0`. Off by default; enabled in Preferences → Integrations.

| Address | Action |
|---|---|
| `/global/fire` (CueTimer) | start the cued row (`start`) |
| `/global/cue` | stop and cue next (`stop`) |
| `/global/pause` | pause or resume (toggle) |
| `/global/restart` | `restart` |
| `/timer/fire s:cue` | start the row whose Cue equals the argument, or whose id does |
| `/timer/cue s:cue` | `setNext` on that row |
| `/freecue/start`, `/stop`, `/pause`, `/resume`, `/restart`, `/next` | the obvious transport command |
| `/freecue/adjust f:minutes` | `adjust` by minutes × 60 000; negative removes time |
| `/freecue/speed i:delta` | `adjustSpeed` |
| `/freecue/hide`, `/freecue/clock` | toggle; an optional `i:0/1` argument sets the value |
| `/freecue/message s:text` | sets the text and shows it |
| `/freecue/message/show i:0/1` | shows or hides the message |
| `/freecue/start/cue s` | start by cue, as `/timer/fire` |
| `/freecue/list/<listId>/<any of the above>` | targets a specific list |

Unknown addresses are counted and logged at debug level. They are not errors.

**Out:** `settings.osc.targets: {host, port, enabled}[]` (at most 8), plus `settings.osc.events`, a record of event to `{enabled, address}`. Each enabled event sends its address to every enabled target.
- **Events:**
  - `start`
  - `pause`
  - `resume`
  - `stop`
  - `alert1`
  - `alert2`
  - `zero` (remaining reaches 0)
  - `overtime` (1 s past zero, overtime rows only)
- **Arguments sent:** `s:listName`, `s:cue`, `s:name`, `i:remainingSeconds`.
- **Default addresses:** `/freecue/event/<event>`.
- **How events are detected:** in main, from engine transitions. The engine emits typed `event` emissions; see section 8. Alert crossings are computed by the integrations ticker from `computeTimer` once per tick per running list, by remembering the last state.

## 4. TCP API (CueTimer-compatible)

**Listener:** TCP on `settings.tcp.port` (default 31601). Off by default.

**Input:** ASCII commands terminated by `$`, with an optional `#arg`. Several commands may arrive in one packet, and a command may be split across packets.

**Supported commands:**

| Command | Action |
|---|---|
| `FireNext` | start |
| `CueNext` | stop |
| `CueCurrent` | stop, then re-cue the stopped row |
| `Pause` | toggle pause/resume |
| `Restart` | restart |
| `Blackout` | toggle hidden |
| `AddMinute` / `SubMinute` | adjust ±60 s |
| `AddXMinutes#n` / `SubXMinutes#n` | adjust ±n min |
| `AddSpeed` / `SubSpeed` | ±5% speed |
| `Message` | toggle the message's visibility |
| `Clock` | toggle clock mode |
| `MoveNextUp` / `MoveNextDown` | move the cue to the previous/next runnable row |
| `FireTimerWithID#x` / `CueTimerWithID#x` | by cue, or by id |
| `SetDuration#hh:mm:ss` | set the duration of the running row, or the cued row |
| `select_list#id` / `ActivateListByGUID#id` | set the active list |
| `ActivateNextList` / `ActivatePreviousList` | change the active list |
| `Fullscreen` / `Preview` / `Presenter` / `NDI` | toggle that output for the active list (desktop only) |

**Output:** while connected, the server sends one JSON line per state change. Changes are throttled to at most 5/s, with a 1 s heartbeat. Each line is terminated by `\n`:

```
{"list":{"id","name"},"row":{"id","cue","name","type"}|null,"state":"normal|alert1|...","phase":"idle|running|paused|ended",
 "display":"4:59","remainingMs":299000|null,"elapsedMs":1000,"speed":100,"hidden":false,"clock":false,
 "message":{"text","visible"},"next":{"cue","name"}|null}
```

Unknown commands are answered with `{"error":"unknown command","command":"X"}`.

**Security:** TCP has no authentication. When it's enabled, the Integrations tab warns that anyone on the network can control the show through it.

## 5. HTTP REST API

**Routes:** on the existing Fastify server.

| Method and path | Purpose |
|---|---|
| `GET /api/v1/status` | `{version, activeListId, lists:[{id,name}]}` |
| `GET /api/v1/lists/:id` | the PublicList, plus `view` (the same compact state as the TCP JSON) |
| `GET /api/v1/state` | the compact state of the active list |
| `POST /api/v1/command` | body `{listId?, cmd: Command}`; same zod schema and the same results as Socket.IO |
| `POST /api/v1/do/:action` | convenience for button devices; `action` is one of start, stop, pause, resume, restart, hide, clock, plus1, minus1, next, message; optional `?list=<id>` |

**Authentication:**
- Every route needs `Authorization: Bearer <key>` or `?key=<key>`.
- The key lives in `settings.apiKey`: 32 hex characters, generated on first enable, and regenerable in Preferences.
- The API is off by default. When off, every route returns 404.
- The PIN does not apply to the API; the key replaces it.
- The existing Host and Origin checks apply.

## 6. Companion module

**Location and stack:** `companion-module/` is a self-contained npm package `companion-module-freecue` built on `@companion-module/base`. The main app does not depend on it.

**Configuration:** host, port (4410) and API key.

**Actions:** start, stop, pause/resume, restart, ±1 min, ±X min, speed ±5%, hide, clock, message show/hide, set message text, start by cue, cue by cue, set next list, toggle output (fullscreen, presenter, preview, ndi). Output toggles go through `POST /api/v1/command` with a new `toggleOutput` command, accepted only from the API or the desktop.

**Feedbacks:** running, paused, alert1, alert2, overtime, hidden, message visible, output on.

**Variables:**
- `display`, `remaining`, `elapsed`, `state`;
- `cue`, `name`;
- `next_cue`, `next_name`;
- `list_name`, `message`, `speed`.

**State feed:**
- Socket.IO, role `display`, on the active list. It follows `settings.activeListId` changes.
- The module computes the countdown locally with the shared timing functions. They are copied into the module at build time, so the module stays self-contained.

**Testing:** unit tests for the action-to-request mapping and the variable formatting. It is not tested inside a real Companion; the README says so.

## 7. Message presets and history

**Data, per list:**
- `messagePresets: string[]` (at most 50, each at most 500 characters);
- `messageHistory: string[]` (the last 20 distinct texts, most recent first). History is added to when a message is shown.

**Commands:**
- `addMessagePreset {text}`
- `removeMessagePreset {index}`
- `showMessageText {text}`, which sets the text and shows it in one step

**UI:** the message bar gains a "Presets" menu with three parts: the saved presets (click shows that preset), "Save current as preset", and the recent history.

## 8. Show log and report

**Engine events:** the engine emits `event` with
`{listId, t, type: 'start'|'stop'|'pause'|'resume'|'end'|'adjust'|'speed'|'forceStart', rowId, cue, name, detail?}`.
Each event is also appended to `list.log`. The log is capped at 5000 entries; the oldest are dropped.
- `end` is emitted when the end action fires.
- `stop` is emitted when a running row is stopped, or replaced by another start.

**Report** (pure function `buildReport(list, offsetMin)`): one entry per row that started in the log, in start order. Each entry has:
- `cue`, `name`;
- `plannedStart` (the force-start time, or the Auto Schedule plan computed at its first start, if any);
- `plannedDuration` (`durationMs`, or for endtime rows the time between start and target);
- `actualStart` (the first start event), `actualEnd` (the first stop or end after the last start);
- `actualDuration` (end − start, minus paused time);
- `overUnder` (actual − planned; positive means over).

**UI:** Options → "Show report…" opens a dialog with a table, totals, "Export CSV" (desktop) and "Clear log".

## 9. Import

**Entry points:**
- **File → Import:** a new dialog with three cards, one each for paste, file (CSV/TSV/xlsx/.freecue.json) and FreeCue list.
- **Paste:** pressing Ctrl+V while the grid has focus and the clipboard holds tabular text opens the same dialog with the data pre-filled.

**Parsing** (client side, in `src/web/lib/import/`):
- CSV: RFC 4180, with the delimiter auto-detected among `,` `;` and tab.
- xlsx: through `read-excel-file`, first sheet.
- JSON: the existing `ListFileSchema`.

**Mapping:**
- The header row is auto-detected. Column names are fuzzy-matched to Cue, Name, Type, Duration, Start time, End time, Alert 1, Alert 2, End action, Speed and Notes.
- The user can remap any column in a select, and preview the first 20 parsed rows with any errors.
- **Rules:**
  - Type text maps through synonyms: "countdown"/"timer" → countdown, "count up" → countup, "end"/"end time" → endtime, "heading"/"section"/"text" → text.
  - Durations go through `parseDuration`. A "Read 4:30 as" option chooses between minutes:seconds (default) and hours:minutes.
  - A Start time column sets `forceStart` on with `startTime`, unless "Use start times as plan only" is chosen. In that case the first start time becomes `scheduleStart` and Auto Schedule is turned on.
  - Rows with a name but no duration and no type become text rows.

**Applying it:** a new command `appendRows {rows: RowFields[], replace: boolean}`, sent in chunks of 200 rows, one undo step per chunk. Replacing clears the rows first in the first chunk.

## 10. Sound cues

**Style fields:**
```
style.sounds: { start: SoundId|null; alert1: SoundId|null; alert2: SoundId|null; end: SoundId|null; volume: 0–100 }
```
- `SoundId` is one of `'chime' | 'beep' | 'double' | 'bell' | 'buzzer' | 'tick'`.
- Defaults: everything null (silent), volume 80.

**Synthesis:** WebAudio only (oscillators and envelopes), in `src/web/lib/sound.ts`. There are no audio files.

**Detection:** a hook `useSoundCues(list, now)` compares the previous and current `activeView`:
- **start:** a new `run.rowId` or `startedAt`;
- **alert1 / alert2:** the state changes into alert1 or alert2;
- **end:** remaining crosses from above 0 to at or below 0, or the run becomes ended.

**Where sounds play:**
- **Electron:** the control window only, so there is one sound per machine. Its `webPreferences` set `autoplayPolicy: 'no-user-gesture-required'`.
- **Browsers:** display routes play unless `?sound=off`, `output=ndi` or `output=preview`. If the AudioContext is suspended, a small "Tap to enable sound" chip appears.
- Remote control pages don't play.

**Settings UI:** Preferences → Sounds, with a select and a ▶ preview button per event, and a volume control.

## Engine and schema changes, together

- **Row:** add `speed` (default 100), `forceStart` (false) and `startTime` (null). Rows saved by Phase 1 load with defaults through zod `.default()`.
- **Run:** add `speed` and `baseMs`.
- **ListState:** add `forceFired`, `messagePresets`, `messageHistory`, `log` and `style.sounds`.
- **AppSettings:** add `activeListId`, `osc {enabled, inPort, targets, events}`, `tcp {enabled, port}`, `api {enabled, key}`.
- **PublicSettings:** expose the integration settings to the desktop only, never to remote clients. The API key is sent only in the desktop's hello ack.
- **New commands:** `setSpeed`, `adjustSpeed`, `addMessagePreset`, `removeMessagePreset`, `showMessageText`, `appendRows`, `clearLog`, and `toggleOutput` (desktop/API only). `setSettings` gains the new fields (desktop only).
- **Moving the cue:** `moveNext {dir: 1 | -1}` moves `nextRowId` to the previous/next runnable row.
- **Saved files:** `show.json` stays at version 1, with the new fields optional. Old files load.

## Architecture

```
src/integrations/
  osc/codec.ts        pure OSC encode/decode
  osc/server.ts       UDP in → command mapping → engine.dispatch
  osc/out.ts          event → UDP out
  osc/map.ts          address → Command (pure, tested)
  tcp/server.ts       TCP listener, $-framing, state push
  tcp/map.ts          CueTimer command → Command (pure, tested)
  state.ts            compactState(list, now, offset) shared by TCP/HTTP/Companion
  events.ts           alert/zero crossing detector (pure, tested)
  manager.ts          starts/stops listeners when settings change
src/server/api.ts     /api/v1 routes (Fastify plugin)
src/engine/report.ts  buildReport (pure)
src/web/lib/import/   csv.ts xlsx.ts mapping.ts (pure, tested)
src/web/lib/sound.ts  synth + useSoundCues
companion-module/     separate package
```

`IntegrationManager` lives in main. It receives the engine and the OutputManager (for `toggleOutput`), and restarts its listeners when `settings` change. Port conflicts are reported as a warning toast and logged; the app keeps running.

## Error handling

- Integration listeners that fail to bind show a sticky warning naming the port. The integration then shows as "not running" in the Integrations tab, with the reason.
- Malformed OSC packets, TCP lines and HTTP bodies are dropped, logged at debug level, and never crash the app. A TCP line longer than 4 KB closes that connection.
- Import errors are shown per row in the preview; invalid rows are skipped, and a count is shown.

## Testing

- **Unit:**
  - speed timing (rebase continuity, pause at a non-100 speed, end instant);
  - force-start firing (once per occurrence, late ticks, across midnight);
  - OSC codec round trip and mapping;
  - TCP framing and mapping;
  - compact state;
  - event detector;
  - report math;
  - CSV/xlsx parsing and column mapping;
  - message presets and history;
  - appendRows chunking.
- **Server:** the HTTP API's auth (404 when off, 401 without the key) and command round trips; the TCP server on an ephemeral port; OSC over UDP to an ephemeral port.
- **E2E (headless):**
  - import by paste: 3 rows from TSV;
  - presets: save one and show it;
  - the report after running two timers;
  - speed ±5% visible in the tile.
- **Electron smoke:** enable OSC, TCP and the API through IPC/settings, send `/global/fire` over UDP and `FireNext$` over TCP, and assert that the row is running.
- **Companion module:** unit tests only.

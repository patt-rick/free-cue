# FreeCue Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement `docs/superpowers/specs/2026-12-16-freecue-phase2-design.md` on branch `phase-2`.

**Architecture:**
- Phase 1 stays as it is: a pure engine in main, Fastify + Socket.IO, and one React app.
- New pure modules (`src/integrations/*`, `src/engine/report.ts`, `src/web/lib/import/*`) carry the logic and are unit-tested.
- Thin adapters (UDP/TCP listeners, Fastify plugin, React dialogs) wire them in.
- `IntegrationManager` in main owns the listeners.

**Tech stack:**
- As Phase 1, plus `read-excel-file` (xlsx parsing in the web app).
- `companion-module/`: `@companion-module/base` in its own package.

**Conventions:**
- **Order:** TDD for every pure module. Run `npm run typecheck && npm test && npm run lint` before each commit.
- **Backward compatibility:** every new persisted field has a zod `.default()` so Phase 1 `show.json` files load.
- **Commits:** end every commit message with the attribution line.

---

## Task 1: Schema and defaults

**Files:** `src/shared/types.ts`, `src/shared/defaults.ts`, `src/shared/protocol.ts`, `src/engine/store.ts`, `tests/unit/store.test.ts`

- **Row:**
  - `speed: number` (10–150, default 100);
  - `forceStart: boolean` (default false);
  - `startTime: string|null` (default null).
- **Run:** `speed?: number`, `baseMs?: number`. Optional, so old files and old code paths treat them as 100 and 0.
- **ListState:**
  - `forceFired: Record<string, number>` (default `{}`);
  - `messagePresets: string[]`;
  - `messageHistory: string[]`;
  - `log: LogEntry[]`;
  - `style.sounds: {start, alert1, alert2, end: SoundId|null; volume: number}`.
- **AppSettings:**
  - `activeListId: string|null`;
  - `osc: {enabled:false, inPort:4779, targets:[], events: Record<OscEvent,{enabled:boolean; address:string}>}`;
  - `tcp: {enabled:false, port:31601}`;
  - `api: {enabled:false, key:null}`.
- **`LogEntry`:** `{t:number; type:'start'|'stop'|'pause'|'resume'|'end'|'adjust'|'speed'|'forceStart'; rowId:string; cue:string; name:string; detail?:string}`.
- **Protocol:**
  - `RowFieldsSchema` gains the three fields with defaults.
  - New commands: `setSpeed{percent:int 10–150}`, `adjustSpeed{delta:int −140..140}`, `addMessagePreset{text}`, `removeMessagePreset{index}`, `showMessageText{text}`, `appendRows{rows: RowFields[] ≤200, replace:boolean}`, `clearLog{}`, `moveNext{dir:1|-1}`, `toggleOutput{kind}`.
  - `setSettings` patch gains `activeListId`, `osc`, `tcp` and `api` (each partial). `api` may also be `{regenerate:true}`.
  - `SHOW_COMMANDS` adds `toggleOutput`.
- **Store:** `StoredListSchema` and the settings schema accept the new fields with defaults. Write a test that loads a Phase 1 `show.json` fixture (version 1, rows with no `speed`) and gets defaults.
- **Commit:** `feat: phase 2 schema with backward-compatible defaults`.

## Task 2: Speed in timing (TDD)

**Files:** `src/shared/timing.ts`, `tests/unit/timing.test.ts`

- Add `const sp = (run.speed ?? 100) / 100`.
- `elapsedOf = (run.baseMs ?? 0) + ((pausedAt ?? now) - startedAt - accumulatedPauseMs) * sp + adjustMs`.
- `endsAt` for duration types is `now + remaining / sp` when running and remaining ≥ 0, else `now + remaining / sp` (in the past).
  - Keep the result identical to Phase 1 when sp = 1, baseMs = 0 and remaining is computed the same way: `now + remaining` = `startedAt + accPause - adjust + duration`.
- **Tests:**
  - 150% for 10 s real gives 15 s elapsed;
  - the rebase helper keeps the counter continuous;
  - `endsAt` at 50% is twice as far away;
  - the Phase 1 results are unchanged at 100%.
- Add a pure helper: `rebaseSpeed(run, row, now, newSpeed) → Run`.

## Task 3: Reducer additions (TDD)

**Files:** `src/engine/reducer.ts`, `src/engine/endActions.ts`, `tests/unit/reducer.test.ts`

- **Start:** `startRun` sets `speed: row.speed ?? 100` and `baseMs: 0` (endtime rows: speed 100).
- **setSpeed / adjustSpeed:** require a duration-type run, otherwise `not adjustable`; then `rebaseSpeed`. Changes to the row's own `speed` field apply at the next start.
- **moveNext:** moves the cue to the previous/next runnable row relative to the current cue (or to the running row if nothing is cued).
- **Messages:**
  - `addMessagePreset`: dedupe, cap 50.
  - `removeMessagePreset`: index bounds checked.
  - `showMessageText`: sets the text, makes it visible, and pushes it to the history (dedupe, most recent first, cap 20).
  - `showMessage{visible:true}` also pushes the current text to the history.
- **appendRows:**
  - Rows are sanitized and given new ids. `replace` empties the rows first.
  - It is one undo step.
  - It recomputes the cue.
  - If `replace` and the running row is gone, the run is cleared.
- **clearLog:** empties `log`.
- **tickList:**
  - Convert counter overrun to real time: `endAt = now + remainingMs / sp`.
  - Repeat and startNext use the real `endAt`. Repeat with speed rebases `baseMs`, which is simpler: start a fresh run segment at `endAt` with `baseMs = 0`, and periods catch-up uses real duration = `duration / sp`.
- **Force start:** a new pure function `forceStartDue(list, ctx) → Row|null`, called from `tickList` before the end actions.
  - A row is due when it is runnable, `forceStart` is set, `startTime` is set, `at = resolveEndTime(startTime, now, offset)` satisfies `at <= now < at + 60000`, and `forceFired[row.id] !== at`.
  - Firing calls `startRow(list, row, at, ctx)` and sets `forceFired = {...forceFired, [row.id]: at}`.
- **Logging:** the reducer and tickList return `events: LogEntry[]` alongside the list.
  - `ApplyResult.events?` and the `tickList` result become `{list, events}`.
  - The engine appends the events to `list.log` (cap 5000) and emits `event` for each.
  - **When each is logged:**
    - `start`: also logs `stop` for the previous run if one existed and wasn't ended.
    - `stop`: logged with the row.
    - `pause` / `resume` / `adjust` (detail = ms) / `speed` (detail = percent).
    - `end`: when the end action fires (hold, stop, startNext's ending row, repeat).
    - `forceStart`.
- **Tests:**
  - speed changes keep the counter continuous;
  - `adjustSpeed` clamps;
  - a stopwatch refuses speed;
  - moveNext in both directions skips text rows;
  - presets and history dedupe and cap;
  - appendRows append/replace with undo;
  - force start fires once, fires exactly at `at` (no drift), doesn't fire after 60 s, and fires again on the next day's occurrence;
  - log entries are produced for each transport command;
  - the end log entry on hold.
- **Commit:** `feat: speed, force start, presets, appendRows, show log`.

## Task 4: Engine wiring and report (TDD)

**Files:** `src/engine/engine.ts`, `src/engine/report.ts`, `tests/unit/report.test.ts`, `tests/unit/engine.test.ts`

- **Engine:**
  - Applies the events from the reducer and from tick, appends them to the log, and emits `event`.
  - `activeList()` returns `settings.activeListId` or the first list.
  - `toggleOutput` is not handled by the engine: `dispatch` returns `{ok:false,error:'not here'}`, and main intercepts it before calling dispatch.
- **buildReport(list, offsetMin, now) → ReportRow[]**, computed from the log as the spec describes:
  - Pause time between `pause` and `resume` entries is subtracted.
  - A row that is still running has `actualEnd = null` and its duration counted to `now`.
- **Tests:** two rows run with a pause, giving the correct durations and over/under; a running row; repeated starts of the same row produce two entries.
- **Commit.**

## Task 5: OSC codec and mapping (TDD)

**Files:** `src/integrations/osc/codec.ts`, `src/integrations/osc/map.ts`, `tests/unit/osc.test.ts`

- **Codec:**
  - `encodeMessage(address, args: OscArg[]) → Buffer`, `decodePacket(buf) → OscMessage[]` (flattening bundles).
  - `OscArg = {type:'i'|'f'|'s'|'b'|'T'|'F'|'N', value?}`.
  - Strings are padded to 4 bytes; ints and floats are big-endian.
- **Map:** `oscToCommands(msg, ctx:{list: ListState|undefined}) → {listId: string|null, cmds: Command[]} | null`, following the table in the spec.
  - `/timer/fire` looks up a row by `cue === arg` first, then by `id`.
  - The pause toggle reads `isPaused(list.run)`.
- **Tests:** a round trip of every type; a bundle with two messages; malformed packets return `[]` and do not throw; every row of the mapping table; the `/freecue/list/<id>/start` prefix.
- **Commit.**

## Task 6: TCP framing and mapping (TDD)

**Files:** `src/integrations/tcp/map.ts`, `src/integrations/tcp/framer.ts`, `src/integrations/state.ts`, `tests/unit/tcp.test.ts`

- **Framer:** `createFramer(onCommand: (name, arg|null) => void)` returns `{push(chunk: string): boolean}`. It splits on `$` and keeps the partial remainder. It returns false (meaning close the connection) when the buffer exceeds 4096 characters without a `$`.
- **Map:** `tcpToAction(name, arg, ctx) → {kind:'cmd', listId, cmds} | {kind:'list', listId} | {kind:'output', output} | {kind:'unknown'}`, following the table in the spec. Command names are case-insensitive.
- **State:** `compactState(list, now, offsetMin)` produces the JSON shape in the spec and reuses `activeView` logic (move `activeView` / `timerText` from `src/web/lib/view.ts` to `src/shared/view.ts` and re-export from web).
- **Tests:** framing (split and multiple commands per chunk, overflow); mapping (every command); compactState for idle, running, alert and ended.
- **Commit.**

## Task 7: Event detector and OSC out

**Files:** `src/integrations/events.ts`, `src/integrations/osc/out.ts`, `tests/unit/events.test.ts`

- **`createEventDetector()`** returns `{update(list, now): OscEvent[]}`. It remembers per list `{runKey, state, crossedZero, overtimeSent}` and emits:
  - `alert1` / `alert2` on entering those states;
  - `zero` when remaining crosses ≤ 0 (or the run becomes ended);
  - `overtime` when an overtime row reaches remaining ≤ −1000.

  Start, pause, resume and stop come from the engine `event` stream. `out.ts` merges both sources.
- **`createOscOut(send: (host, port, buf) => void)`** returns `{emit(event, list, row, remainingMs, settings)}`, sending to the enabled targets with the enabled event addresses.
- **Tests:** the detector sequence over a simulated run; out builds the right packets, and skips disabled targets and events.
- **Commit.**

## Task 8: Integration listeners and manager

**Files:** `src/integrations/osc/server.ts`, `src/integrations/tcp/server.ts`, `src/integrations/manager.ts`, `tests/server/integrations.test.ts`

- **OSC server:** a `dgram` socket on the in port. Each packet is decoded and mapped, then `engine.dispatch` is called. Errors are swallowed and logged.
- **TCP server:**
  - A `net` server. Each socket gets a framer, and actions are dispatched.
  - **List actions** set `activeListId` via `engine.dispatch(null,{type:'setSettings',patch:{activeListId}})`.
  - **Output actions** call `onOutput(kind, listId)`.
  - **State push:** subscribes to engine `list` events for the active list, throttled to 200 ms, with a 1 s heartbeat timer.
  - Unknown commands are answered with an error line.
- **Manager:** `IntegrationManager(engine, {onOutput, log, warn})` with `apply(settings)`.
  - It diffs the settings and starts or stops the OSC in, OSC out and TCP listeners.
  - It runs the event detector on a 100 ms ticker, alongside the engine tick in main.
  - It reports `status(): {osc:{running, error?}, tcp:{running, error?}}`.
- **Tests (real sockets on ephemeral ports):**
  - UDP `/global/fire` starts a row;
  - TCP `FireNext$` starts a row and the client receives a JSON state line;
  - TCP `select_list#id$` switches the active list;
  - a port already in use reports an error and does not throw.
- **Commit.**

## Task 9: HTTP API

**Files:** `src/server/api.ts`, `src/server/server.ts`, `tests/server/api.test.ts`

- A Fastify plugin registered from `startServer`, with a new option `onOutput?: (kind, listId) => void`.
- **Auth:** `settings.api.enabled` must be true, or the route returns 404. A missing or bad key gives 401. Compare with `safeEqual`.
- **Routes:** as in the spec.
  - `/api/v1/command` validates with `CmdEnvelopeSchema`. `toggleOutput` goes to `onOutput`; `setSettings` is rejected with 403.
  - `/api/v1/do/:action` maps to commands.
- **Socket.IO additions:**
  - The desktop hello ack gets `desktopSettings` (the full integration settings, including the API key).
  - Remote clients never see it.
  - After a settings change, the desktop sockets receive `desktop:settings`.
- **Tests:** 404 when off; 401 without a key; 200 with it; a command round trip; `do/start`; `setSettings` refused; state shape.
- **Commit.**

## Task 10: Main wiring

**Files:** `src/main/index.ts`, `src/main/windows.ts`, `src/main/ipc.ts`

- **Startup:** create `IntegrationManager` after the server starts, with `onOutput` routed to `outputs.toggle(kind, listId)`. Call `manager.apply(engine.getShow().settings)` at start and on every engine `settings` change. To make that possible, the engine emits `settings` with the full settings to main listeners on a separate `settingsFull` event.
- **Commands:** route `toggleOutput` sent from the desktop socket to the OutputManager in main. The socket handler calls the server option `onOutput` for that command.
- **Sound:** the control window's `webPreferences` gain `autoplayPolicy: 'no-user-gesture-required'`.
- **IPC:** add `integrations:status`.
- **Commit.**

## Task 11: Web UI

**Files:**
- `src/web/screens/control/{CommandBar,CueGrid,RowDialog,MessageBar,Preferences,MenuBar,Control}.tsx`
- new: `ReportDialog.tsx`, `ImportDialog.tsx`, `IntegrationsTab.tsx`, `SoundsTab.tsx`
- `src/web/lib/sound.ts`, `src/web/lib/import/{csv,xlsx,mapping}.ts`
- `tests/ui/*.test.tsx`

- **CommandBar:**
  - The tile shows "×1.25"-style speed when it isn't 100%.
  - A "Speed" group with −5% and +5% buttons and the current %.
- **Grid:**
  - A Speed column, editable as a number 10–150.
  - The Start column shows ⏰ HH:MM:SS for force-start rows and can be edited to set `forceStart` and `startTime`. An empty value clears it.
- **RowDialog:** fields for Speed, plus Start at with a Force checkbox.
- **MessageBar:** a Presets ▾ menu (presets, "Save current as preset", a Recent section with history, × to remove a preset).
- **MenuBar:**
  - Options → Show report…
  - File → Import… opens the new ImportDialog. The old JSON path is kept inside it.
  - Edit → Paste rows (Ctrl+V on the grid opens ImportDialog prefilled).
- **ReportDialog:** a table, totals, Export CSV (desktop: through a new IPC `file:saveText`; browser: a download via Blob), and Clear log.
- **ImportDialog:**
  - Paste area / file picker.
  - The parse runs, then the mapping selects, the "Read 4:30 as" option, "Start times: force start / plan only", and append/replace.
  - A preview with errors, then Import, which sends `appendRows` in chunks of 200.
  - The xlsx library is loaded with a dynamic `import()`.
- **Preferences:**
  - **Sounds tab:** selects, ▶ preview, volume.
  - **Integrations tab** (desktop only):
    - OSC: enable, in port, targets editor (add/remove host:port with enabled), and an events table (enable and address).
    - TCP: enable and port, with the security warning.
    - HTTP API: enable, key with copy and regenerate, example curl and the URL.
    - Status line per integration, from IPC `integrations:status`.
- **Sound:** `sound.ts` synthesizes the six sounds. `useSoundCues` runs in Control (when `bridge()?.isControl`) and in Display (browser only, unless `sound=off`, ndi or preview). The Display shows a "Tap to enable sound" chip when the AudioContext is suspended and any sound is configured.
- **Active list:** the desktop Control sends `setSettings{activeListId}` when it switches tabs.
- **Tests:**
  - the CSV parser (quotes, delimiters);
  - mapping (header detection, synonyms, the 4:30 option, start-time modes);
  - the Report dialog renders totals;
  - the presets menu sends the right commands;
  - `useSoundCues` triggers on transitions (with a mocked player).
- **Commit.**

## Task 12: Companion module

**Files:** `companion-module/{package.json, companion/manifest.json, companion/HELP.md, src/main.js, src/actions.js, src/feedbacks.js, src/variables.js, src/api.js, test/*.test.js, README.md}`

- Plain JS (ESM), `@companion-module/base` ^1.x, `socket.io-client`.
- The timing code is a vendored copy of `computeTimer` / `formatTimer`. A copy script (`npm run vendor`) compiles `src/shared/timing.ts` and `format.ts` with esbuild into `companion-module/src/vendor/`.
- The actions, feedbacks and variables listed in the spec.
- Unit tests with `node --test` for the action → HTTP request mapping (a fake fetch) and the variable values from a sample state.
- Not built into the app installer. The README explains how to load it as a developer module in Companion.
- **Commit.**

## Task 13: E2E, Electron smoke, docs, release

- **Browser e2e** (`tests/e2e/smoke.mjs`): add paste import of 3 TSV rows, save and show a preset, the report showing 2 rows after running two timers, and speed +5% showing in the tile.
- **Electron smoke:** enable the integrations through the desktop socket (`setSettings`), send `/global/fire` over UDP and `FireNext$` over TCP, and call the HTTP `do/pause` with the key. Assert the state after each.
- **README:** document the integrations (ports, OSC address table, TCP commands, HTTP examples, Companion) and the new features.
- Bump the version to 0.2.0, run `npm run dist`, and do the Opus review. Fold in the fixes, merge to main, push, and make the GitHub release v0.2.0.

---

## Amendments from the Opus plan review (2026-12-16). These override the spec and the tasks above.

1. **`setSettings` deep-merges** `osc`, `tcp` and `api` per key; arrays (`targets`, `allowFrom`) are replaced whole.
   - `api.regenerate` is a command flag the engine handles: it generates a new key and never stores the flag.
   - The first `api.enabled = true` with no key also generates one.
2. **`toggleOutput` is desktop-only on sockets.** A non-desktop socket gets `forbidden`, with a test. HTTP allows it with the key.
3. **What clients receive:**
   - `log` is not in `PublicList`. It is fetched with the socket event `log:get {listId}` (controls only) or `GET /api/v1/lists/:id/log`.
   - The log is capped at 2000 entries.
   - `forceFired` is pruned to existing rows on every row change.
   - `messageHistory` is capped at 20.
4. **Engine-level event detector.**
   - `Engine.tick()` computes each running list's view *before* `tickList`, compares it with the last remembered state, and emits `cue` events: `alert1` / `alert2` on entering those states, `zero` when remaining reaches ≤ 0, and `overtime` at ≤ −1000 for overtime rows.
   - Transport events come from the reducer.
   - The engine emits all of them as `event`. The server relays them to the list room as `list:event`.
   - OSC out and the sound cues use this one stream; the web app does no client-side transition detection.
5. **`forceStartDue` runs before the no-run/paused/ended guard** in `tickList`, and is tested from idle and from paused.
6. **Force start guard.**
   - `forceFired[rowId]` stores the local `YYYY-MM-DD HH:MM:SS` key of the occurrence, so a DST change or a zone change does not fire the same local time twice.
   - A row that is already the live run is skipped.
   - When several rows are due, the one with the latest `at` fires and every due row is marked as fired.
7. **Report data.**
   - The `start` log entry carries `plannedStartMs` (the force-start instant, or the Auto Schedule plan at start time, or null) and `plannedDurationMs` (real-time duration at the row's speed).
   - The signature is `buildReport(log, now)`. It works only from the log, so later edits and deletes don't matter.
8. **Settings everyone sees.** `PublicSettings` carries `activeListId` and `outputs: {fullscreen, presenter, preview, ndi: string[]}`. Main pushes output status into the engine with `engine.setOutputs()`, which emits settings. Companion follows `activeListId` by sending `subscribe`.
9. **OSC and TCP settings** gain `bind` (default `0.0.0.0`) and `allowFrom` (a list of IPs; empty means any). The Integrations tab warns that OSC and TCP have no PIN, and gives a stronger warning when a PIN is set.
10. **IntegrationManager.**
    - `apply()` calls are serialized (queued).
    - It diffs only the listener fields: enabled, port, bind, allowFrom, targets and events.
    - `stop` destroys open TCP sockets.
    - Port fields commit with a Save button, not on each keystroke.
    - Main calls `manager.close()` in `before-quit`.
11. **Active list.** The desktop control follows `activeListId`: when it changes from outside (TCP or the API), the desktop switches tab. Tabs show a dot on the active list.
12. **Auto Schedule** (`planSchedule`):
    - Force-start rows anchor the chain at their `startTime`.
    - Planned durations use real time, `durationMs * 100 / speed`.
    - TDD.
13. **Speed math.**
    - `endsAt` uses the closed form `startedAt + accumulatedPauseMs + (duration - baseMs - adjustMs) / sp`.
    - The repeat fresh segment zeroes `baseMs`, `adjustMs` and `accumulatedPauseMs`.
    - `setSpeed` / `adjustSpeed` on an ended (held) run is refused with `not running`.
14. **Which rows take speed:** countdown, count-up and stopwatch. End time and clock rows refuse it with `not adjustable`.
15. **xlsx cells.** Date values are read with `getUTCHours/Minutes/Seconds`. A number below 1 is a day fraction (× 86 400 000). Other numbers are minutes. Both have tests.
16. **`appendRows`** takes `importId`. Chunks with the same `importId` merge into a single undo step. The list is capped at 2000 rows, and anything over the cap returns the error `too many rows`.
17. **Sounds** play on `list:event`, never on first render or reconnect.
   - The control window plays only for the list it is showing.
   - The browser display shows a small "🔇 tap for sound" chip in the bottom-left corner, which fades to 20% after 5 s. It appears only when sounds are configured and the AudioContext is suspended.
18. **OSC arguments are coerced.**
    - Float or int numbers are accepted; `adjust` is rounded to whole ms; speed accepts `i` or `f`.
    - Text is truncated to 500 characters.
    - A bad argument means the message is ignored.
19. **TCP compatibility.**
    - Command names come from the CueTimer public API docs: `github.com/MortenBrekkeStensland/api_public_cuetimer` `tcp.md` / `osc.md`, as recorded in the research notes. The `/global/cue` = stop meaning comes from the CueTimer user guide table.
    - State push is a setting, `tcp.pushState`, which defaults to true and matches CueTimer's 200 ms state feed. `Subscribe$` / `Unsubscribe$` switch it per connection.
    - Byte-level fixtures go in the tests.
20. **API key exposure.**
    - `?key=` is accepted only on `/api/v1/do/*`. Every `/api` response sends `Referrer-Policy: no-referrer`.
    - The key is stored in plain text in `show.json` (local user profile); this is documented.
    - The Integrations tab shows the *bound* port.
    - Companion syncs the clock with the existing `clock` socket event.

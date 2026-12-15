# FreeCue Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build FreeCue Phase 1: a Windows Electron stage timer with a cue list engine and Fullscreen, Presenter, Preview, LAN browser and NDI outputs, as specified in `docs/superpowers/specs/2026-12-15-freecue-phase1-design.md`.

**Architecture:** A pure TypeScript engine runs in Electron main and owns all state. A Fastify + Socket.IO server on one port serves a single React web app. That app provides the control, display and presenter screens to both the desktop windows and LAN browsers. Screens compute the countdown locally from a run anchor plus a server clock offset. NDI frames come from an offscreen BrowserWindow rendering the display route.

**Tech Stack:**
- **Runtime and build:** Electron 39+, electron-vite 6, TypeScript 5 (strict), React 19.
- **Server:** Fastify 5, @fastify/static, socket.io 4 / socket.io-client.
- **Libraries:** zod 4, qrcode, nanoid, electron-log, @stagetimerio/grandiose (optional).
- **Tests and packaging:** Vitest 3 with @testing-library/react and jsdom, Playwright (CDP), electron-builder (NSIS).

**Conventions:**
- All times are epoch ms on the **server** clock.
- Durations are in ms.
- IDs come from `nanoid(10)`.
- Strings shown to users are sentence case.
- Run `npm run typecheck` (local tsc, never `npx tsc`), `npm test` and `npm run lint` before each commit.
- Commit messages use the `feat:` / `fix:` / `test:` / `chore:` prefixes and end with the attribution line from the session.

---

## File map

| File | Responsibility |
|---|---|
| `src/shared/types.ts` | All shared data types (Row, Run, ListState, ShowState, DisplayStyle, AppSettings) |
| `src/shared/defaults.ts` | `newRow(type)`, `newList(name)`, `defaultStyle()`, `defaultSettings()` |
| `src/shared/timing.ts` | `computeTimer(row, run, now)`, `isRunnable(row)`, `nextRunnable(rows, fromId)` |
| `src/shared/format.ts` | `formatTimer(ms, opts)`, `formatClock(epoch, opts)`, `parseDuration(text)` |
| `src/shared/schedule.ts` | `planSchedule(rows, scheduleStart, now, tz)` |
| `src/shared/protocol.ts` | zod schemas for socket messages and every command; `Command` union |
| `src/engine/reducer.ts` | `applyCommand(list, cmd, now) → {list, error?}` (pure, includes undo stack) |
| `src/engine/endActions.ts` | `tickList(list, now) → list` (pure; applies end actions at zero) |
| `src/engine/engine.ts` | `Engine` class: holds ShowState, dispatches, ticks, emits changes |
| `src/engine/store.ts` | load/save `show.json` atomically, corrupt recovery, debounce |
| `src/server/server.ts` | `startServer({engine, port, webRoot, assetsDir}) → {port, close}` |
| `src/server/auth.ts` | `isLoopback(addr)`, `PinGuard` with rate limiting |
| `src/server/share.ts` | `lanAddresses()` |
| `src/server/assets.ts` | upload (base64 via socket) and serve image assets |
| `src/main/main.ts` | app lifecycle, wiring engine + server + windows + IPC |
| `src/main/windows.ts` | `OutputManager`: control, fullscreen, presenter, preview windows |
| `src/main/ndi.ts` | `NdiOutput`: offscreen window → grandiose sender, availability probe |
| `src/main/ipc.ts` | IPC handlers for outputs, displays list, file dialogs |
| `src/preload/index.ts` | `window.freecue` bridge (outputs, displays, files) |
| `src/web/main.tsx`, `src/web/App.tsx` | hash router → screens |
| `src/web/api/socket.ts` | `useShow(listId, role)` hook: connection, state, `send(cmd)` |
| `src/web/api/clock.ts` | server clock offset estimation, `useNow()` rAF hook |
| `src/web/screens/display/Display.tsx` (+ `.css`) | stage display renderer |
| `src/web/screens/presenter/Presenter.tsx` | presenter compact view + hover controls |
| `src/web/screens/control/*` | `Control.tsx`, `MenuBar.tsx`, `CommandBar.tsx`, `TimerTile.tsx`, `MessageBar.tsx`, `CueGrid.tsx`, `CellEditor.tsx`, `RowDialog.tsx`, `ContextMenu.tsx`, `OutputBar.tsx`, `SharePanel.tsx`, `Preferences.tsx`, `PinPrompt.tsx`, `Toasts.tsx`, `useShortcuts.ts` |
| `tests/**` | unit, server, ui, e2e |

---

## Task 1: Scaffold the project

**Files:** `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`, `vitest.config.ts`, `eslint.config.mjs`, `.gitignore`, `electron-builder.yml`, `src/main/main.ts` (stub), `src/preload/index.ts` (stub), `src/web/index.html`, `src/web/main.tsx` (stub), `LICENSE` (MIT), `README.md`.

- [ ] **Step 1:** Run `npm init -y`, then set `"name":"freecue"`, `"private":true` and `"main":"out/main/index.js"`. Leave `type` unset so main and preload build as CommonJS (electron-vite default).
- [ ] **Step 2:** Install the dependencies.
  ```
  npm i fastify @fastify/static socket.io socket.io-client zod nanoid qrcode electron-log react react-dom
  npm i -D electron electron-vite vite @vitejs/plugin-react typescript @types/node @types/react @types/react-dom @types/qrcode vitest jsdom @testing-library/react @testing-library/user-event eslint typescript-eslint eslint-plugin-react-hooks electron-builder playwright
  npm i -O @stagetimerio/grandiose
  ```
  If an install fails with EPERM (antivirus), retry it.
- [ ] **Step 3:** Write `electron.vite.config.ts` with three builds:
  - main: entry `src/main/main.ts`
  - preload: entry `src/preload/index.ts`
  - renderer: root `src/web`, plugin-react, `build.outDir: out/web`

  Externalize `@stagetimerio/grandiose`.
- [ ] **Step 4:** Add the scripts:
  - `dev` → `electron-vite dev`
  - `build` → `electron-vite build`
  - `start` → `electron-vite preview`
  - `typecheck` → `tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.web.json --noEmit`
  - `test` → `vitest run`
  - `lint` → `eslint src tests`
  - `dist` → `npm run build && electron-builder --win`
- [ ] **Step 5:** Write `vitest.config.ts`. Its environment is `node` by default; `tests/ui/**` uses `jsdom` through `environmentMatchGlobs` or per-file `// @vitest-environment jsdom`. Include `tests/**/*.test.ts(x)`.
- [ ] **Step 6:** Write stub main code that opens a window showing "FreeCue", then run `npm run build`. Expected: `out/main`, `out/preload` and `out/web` exist.
- [ ] **Step 7:** Commit `chore: scaffold electron-vite project`.

## Task 2: Shared types and defaults

**Files:** `src/shared/types.ts`, `src/shared/defaults.ts`, `tests/unit/defaults.test.ts`

- [ ] **Step 1: Write the types.** These are exactly as in the spec, plus the following.
  ```ts
  export type TimerState = 'idle'|'normal'|'alert1'|'alert2'|'overtime'|'paused'
  export interface DisplayStyle {
    colors: Record<TimerState, { bg: string; fg: string }>
    font: string; bold: boolean
    show: { clock: boolean; name: boolean; progress: boolean; message: boolean; logo: boolean }
    size: { digits: number; name: number; clock: number }   // percent 50–150
    progressDirection: 'ltr'|'rtl'                           // direction the used part grows
    clock24h: boolean; clockSeconds: boolean
    alwaysShowHours: boolean
    logo: string|null; background: string|null; backgroundOpacity: number // 0–100
    ndiAlpha: boolean
  }
  export interface AppSettings { port: number; controlPin: string|null; fullscreenDisplayId: number|null }
  export interface ListState { /* as spec */ undo: Row[][]; redo: Row[][] }
  ```
  Undo and redo are stored on the list but stripped before broadcast; see Task 7.
- [ ] **Step 2: Write the defaults.**
  - **Colours:**
    - idle `{bg:'#000000', fg:'#8a8a8a'}`
    - normal `{bg:'#000000', fg:'#ffffff'}`
    - alert1 `{bg:'#FF8C00', fg:'#ffffff'}`
    - alert2 `{bg:'#E8240C', fg:'#ffffff'}`
    - overtime `{bg:'#E8240C', fg:'#ffffff'}`
    - paused `{bg:'#000000', fg:'#8a8a8a'}`
  - **Font:** `'Inter'`, bold.
  - **Visibility:** all elements shown except the logo.
  - **Sizes:** 100 for digits, name and clock.
  - **Progress bar:** ltr.
  - **Clock:** clock24h true, clockSeconds false, alwaysShowHours false.
  - **Images:** logo and background null; backgroundOpacity 70; ndiAlpha false.
  - **`newRow(type)` defaults:** duration 10 min; alert1 90 s; alert2 null; endAction `hold`; for endtime rows, `endTime` is now + 10 min rounded to the minute ("HH:MM:00").
  - **`newList(name)`:** a single list with an empty rows array.
- [ ] **Step 3: Write the tests.** `newRow('countdown')` has a 600000 ms duration, alert1 90000, endAction hold, and a 10-char id. `defaultStyle().colors.alert1.bg === '#FF8C00'`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS. Then commit `feat: shared types and defaults`.

## Task 3: Timing math (TDD; the critical module)

**Files:** `src/shared/timing.ts`, `tests/unit/timing.test.ts`

Interface:
```ts
export interface TimerView { phase: 'idle'|'running'|'paused'|'ended'; state: TimerState
  displayMs: number /* signed: negative = overtime for countdown-like */
  remainingMs: number|null; elapsedMs: number; progress: number /* 0..1 used */; endsAt: number|null }
export function computeTimer(row: Row|null, run: Run|null, now: number): TimerView
export function isRunnable(row: Row): boolean           // false for text, spacer
export function nextRunnable(rows: Row[], afterId: string|null): Row|null
export function resolveEndTime(hhmmss: string, from: number): number // next occurrence ≥ from (local tz)
```

Rules (from the spec):
- `elapsed = ((run.pausedAt ?? now) - run.startedAt) - run.accumulatedPauseMs + run.adjustMs`
- countdown: `remaining = duration - elapsed`, `displayMs = remaining`
- countup: `displayMs = elapsed`, `remaining = duration - elapsed`
- endtime: `remaining = run.scheduledEndAt - (run.pausedAt ?? now) + run.adjustMs` (while paused, `scheduledEndAt` is shifted on resume), `displayMs = remaining`
- stopwatch: `displayMs = elapsed`, `remaining = null`
- clock: `displayMs = now`, `remaining = null`
- **state priority:**
  1. paused (`pausedAt != null` and phase not ended): `paused`
  2. no run, or the row is not the run row: `idle`
  3. `remaining != null && remaining < 0`: `overtime`
  4. ended (hold): `alert2` if alert2 is set, else `overtime`
  5. remaining ≤ alert2: `alert2`
  6. remaining ≤ alert1: `alert1`
  7. otherwise `normal`
- `phase` is `ended` when `run.ended === true`. Add `ended?: boolean` to `Run`; it is set by the hold action.
- `progress = clamp01(elapsed / duration)` for countdown and countup; for endtime, `clamp01((now - startedAt)/(scheduledEndAt - startedAt))`; 0 for the rest.
- `endsAt`: countdown/countup → `startedAt + accumulatedPauseMs - adjustMs + duration` when running (null when paused); endtime → `scheduledEndAt - adjustMs`.

- [ ] **Step 1:** Write the failing tests, one `it` each:
  1. Countdown 60 s started at t=0: at now=10 000, displayMs 50 000, state normal, progress ≈ 0.1667.
  2. Alerts with alert1 40 s and alert2 20 s: at now=25 000 → alert1, at now=45 000 → alert2, at now=61 000 → overtime with displayMs −1000.
  3. Pause: pausedAt=30 000 and now=50 000 → displayMs 30 000, state paused, endsAt null.
  4. Resume accounting: accumulatedPauseMs 20 000, pausedAt null, now 50 000 → displayMs 30 000.
  5. Adjust: adjustMs −60 000 (+1 min) on a countdown, now 10 000 → displayMs 110 000.
  6. Count up 60 s at now=50 000: displayMs 50 000, remaining 10 000 (≤ alert1 40 s, so state alert1).
  7. Stopwatch: displayMs equals elapsed, state normal, remaining null.
  8. End time: scheduledEndAt 100 000, now 40 000 → displayMs 60 000.
  9. Ended hold with alert2 set: state alert2 and displayMs 0. When the run carries `ended:true` and `pausedAt === endInstant`, displayMs is `max(0, remaining)` = 0.
  10. No run: phase idle, state idle; displayMs is the duration for countdown, 0 for countup and stopwatch.
  11. `isRunnable`: text and spacer are false, the rest true. `nextRunnable` skips text and spacer and returns null at the end.
  12. `resolveEndTime('00:30:00', <23:50 local>)` returns tomorrow 00:30 (40 minutes later).
- [ ] **Step 2:** Run `npx vitest run tests/unit/timing.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `timing.ts` with these rules.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then commit `feat: pure timing math`.

## Task 4: Formatting and duration parsing

**Files:** `src/shared/format.ts`, `tests/unit/format.test.ts`

- `formatTimer(ms, {alwaysShowHours=false, hideLeadingZeros=true, overtimePlus=true})`:
  - Use `Math.ceil` for a positive countdown, so 59 999 shows 1:00, and floor for elapsed. Pass `{roundUp:boolean}`.
  - Under an hour: `m:ss`. From an hour up: `h:mm:ss`. When hideLeadingZeros is false: `mm:ss` / `hh:mm:ss`.
  - Negative values get a `+` prefix.
- `formatClock(epoch, {h24, seconds})`: for example `21:49` or `9:49 PM`.
- `formatHms(ms)`: always `hh:mm:ss`, for the grid.
- `parseDuration(text)`:
  - accepts `"1:30"` → 90 000, `"1:02:03"` → 3 723 000, `"90"` → 90 min, `"1h"`, `"10m"`, `"45s"`;
  - returns null if the text is invalid.
- `parseTimeOfDay("14:30")` returns `"14:30:00"`, or null if the text is invalid.

- [ ] **Steps:** Write the tests for each case above, including `formatTimer(-9000)` → `+0:09` and `formatTimer(60000,{roundUp:true})` → `1:00`. Run them and see them fail, implement, see them pass, and commit `feat: time formatting and parsing`.

## Task 5: Auto Schedule planner

**Files:** `src/shared/schedule.ts`, `tests/unit/schedule.test.ts`

```ts
export type Planned = { start: number; end: number } | null
export function planSchedule(rows: Row[], scheduleStart: string|null, now: number): Record<string, Planned>
```

- The cursor starts at `scheduleStart` resolved for today (local), or at `now` when that is null.
- Countdown and countup rows: `{start: cursor, end: cursor+duration}`, and the cursor moves to the end.
- Endtime rows: `{start: cursor, end: resolveEndTime(endTime, cursor)}`, and the cursor moves to that end. This row is the anchor.
- Text rows: `{start: cursor, end: cursor}`, cursor unchanged.
- Stopwatch, clock and spacer rows: `null`; the chain breaks and the cursor becomes `null`.
- A row reached while the cursor is null: an endtime row re-anchors the cursor (start = its end); any other row gets `null`.

- [ ] **Steps:** Write tests for:
  - three countdowns of 10, 20 and 5 min from 09:00, giving ends 09:10, 09:30 and 09:35;
  - an endtime 10:00 row after a 09:30 end, giving `{start 09:30, end 10:00}` and the next row starting at 10:00;
  - a spacer breaking the chain, giving the next countdown null;
  - a text row passing through.

  Implement, see the tests pass, and commit `feat: auto schedule planner`.

## Task 6: Command protocol schemas

**Files:** `src/shared/protocol.ts`, `tests/unit/protocol.test.ts`

- **Commands:** a zod discriminated union on `type` covering every command in the spec. Payload shapes:
  - `start {rowId?: string}`
  - `setNext {rowId: string}`
  - `adjust {ms: int}`
  - `addRow {rowType, afterId?: string|null, fields?: Partial<RowFields>}`
  - `updateRow {id, patch: Partial<RowFields>}`
  - `deleteRows {ids: string[]}`
  - `moveRow {id, toIndex:int≥0}`
  - `duplicateRow {id}`
  - `setMessage {text: string≤500}`
  - `showMessage {visible:boolean}`
  - `setMessageMode {mode:'bar'|'full'}`
  - `toggleHidden {}`, `toggleClock {}`
  - `setAutoSchedule {on:boolean}`
  - `setScheduleStart {time: string|null}`
  - `setStyle {patch: deep partial of DisplayStyle}`; deep partial via `z.object(...).partial()` per nested object
  - `importList {list: unknown}`; validated by `ListFileSchema`
  - `undo {}`, `redo {}`
  - stop, pause, resume and restart with `{}`

  `RowFields` excludes `id`. Durations are ints from 0 to 99 h.
- **Show-level commands:** `addList {name}`, `renameList {listId,name}`, `removeList {listId}`, `setSettings {patch}`.
- **Socket messages:**
  - `HelloSchema {role:'control'|'display'|'presenter', listId: string|null, pin?: string}`
  - `CmdEnvelopeSchema {listId: string|null, cmd: Command}`
- **Files:** `ListFileSchema {version:1, list: {name, rows: Row[], autoSchedule, scheduleStart, style}}`.
- **Types:** export them with `z.infer`.

- [ ] **Steps:** Test that a valid start parses, that `adjust {ms:'x'}` fails, that an unknown type fails, and that `updateRow` with `durationMs:-1` fails. Implement, see the tests pass, and commit `feat: command protocol schemas`.

## Task 7: Engine reducer and end actions (TDD)

**Files:** `src/engine/reducer.ts`, `src/engine/endActions.ts`, `tests/unit/reducer.test.ts`, `tests/unit/endActions.test.ts`

`applyCommand(list: ListState, cmd: Command, now: number): { list: ListState; error?: string }` is pure: it returns a new object and never mutates its input. Behaviour:
- **start:**
  1. Find the target: `rowId`, else `nextRowId`, else the first runnable row. A row that isn't runnable gives the error `'not runnable'`; a missing row gives `'no row'`.
  2. Set `run = {rowId, startedAt: now, pausedAt:null, accumulatedPauseMs:0, adjustMs:0}`. For endtime rows, add `scheduledEndAt: resolveEndTime(endTime, now)`.
  3. Set `nextRowId = nextRunnable(rows, rowId)?.id ?? null`.
- **stop:**
  - Set `run = null`.
  - `nextRowId` stays the same if it is set. If it is null, set it to `nextRunnable` after the stopped row.
  - Spec rule: "stop & cue next".
- **pause:** If running and not paused, set `pausedAt = now`; otherwise the error `'not running'`.
- **resume:**
  - If paused: add `now - pausedAt` to `accumulatedPauseMs`; for endtime rows, also add the same amount to `scheduledEndAt`.
  - Then set `pausedAt = null`.
  - If the run had `ended`, clear it as well: run.ended = false and `startedAt` keeps its value.
- **restart:** Like start on the same `run.rowId`. With no run, restart the cued row.
- **setNext:** The row must exist and be runnable.
- **adjust:**
  - Requires a run. Countdown and endtime: `adjustMs -= ms`, so +60000 means more time. Countup and stopwatch: `adjustMs += ms`.
  - If the run is ended (hold) and the result has remaining > 0, clear `ended` and `pausedAt`, and set `accumulatedPauseMs` so the timer continues. Simpler alternative, which we use: `startedAt += (now - pausedAt)`, then clear `pausedAt` and `ended`.
- **Edit commands** (addRow, updateRow, deleteRows, moveRow, duplicateRow, importList rows):
  - Push `structuredClone(rows)` onto `undo` (cap 100) and clear `redo`.
  - addRow inserts after `afterId`, or at the end.
  - deleteRows: if the running row is deleted, the run becomes null; if the cued row is deleted, recompute the cued row.
  - updateRow cannot change `id`. Changing the type of the running row to a non-runnable type stops the run.
  - duplicateRow inserts the copy below with a new id.
- **undo/redo:** Swap rows with the stacks. Afterwards, validate `run.rowId` and `nextRowId` still exist; if not, null them.
- **Message, display and style commands:** Straightforward field sets. `setStyle` deep-merges one level: colours per state merge, `show` and `size` merge.
- **Every success:** `rev + 1`.

`tickList(list, now)` (in endActions.ts) handles a timer reaching zero. It only acts if a run exists, it isn't paused or ended, and `computeTimer` gives `remainingMs != null && remainingMs <= 0`. The exact end instant `endAt` is the time at which remaining hit 0: `now + remainingMs` (remaining ≤ 0). Per endAction:
- **overtime:** Set `run.overtimeNotified = true` and change nothing else; this marks the crossing once. Add `overtimeNotified?: boolean` to Run.
- **hold:** `pausedAt = endAt`, `ended = true`.
- **repeat** (countdown/countup only, otherwise hold): `startedAt = endAt`, `accumulatedPauseMs = 0`, `adjustMs = 0`.
- **startNext:**
  - `n = nextRunnable(rows, run.rowId)`.
  - If there is a next row, start it at `endAt`: the run is `{rowId:n.id, startedAt:endAt, ...}`, endtime rows resolve `scheduledEndAt` from `endAt`, and `nextRowId` is set to the row after n. If there is none, hold.
- **stop:** `run = null` and `nextRowId = nextRunnable(rows, rowId)?.id ?? null`.

A tick that changes the list bumps `rev`. A tick that changes nothing returns the same object by reference, so the engine knows not to broadcast.

- [ ] **Step 1: Write the failing reducer tests.**
  1. Start with no args starts the first runnable row, skipping a leading Text row, and cues the next one.
  2. Start on a spacer is rejected.
  3. Pause then resume after 5 s leaves `accumulatedPauseMs` at 5000.
  4. Adjust +60 s on a countdown gives `displayMs` +60 s; on a countup it gives −60 s.
  5. Deleting the running row clears the run.
  6. addRow→undo→redo returns the rows to their state after the add.
  7. Undo after deleting the cued row restores the row; nextRowId stays null until recomputed. Accept null.
  8. updateRow with an invalid patch is rejected by the schema (covered in the protocol tests); updateRow on an unknown id gives the error `'no row'`.
  9. Every success increments `rev`.
- [ ] **Step 2: Write the failing end-action tests.**
  1. Countdown 10 s with hold: tick at 10 050 gives ended, pausedAt 10 000 and displayMs 0.
  2. With overtime: the tick at 10 050 sets `overtimeNotified`, and computeTimer at 12 000 gives −2000.
  3. Repeat: the tick at 10 050 sets startedAt to 10 000.
  4. startNext: row B starts at exactly 10 000, not 10 050, so there is no drift.
  5. startNext on the last row holds.
  6. Stop: run null, next cued.
  7. A second tick with nothing to do returns the same reference.
- [ ] **Step 3:** Implement and see the tests pass, then commit `feat: engine reducer and end actions`.

## Task 8: Engine class and store

**Files:** `src/engine/engine.ts`, `src/engine/store.ts`, `tests/unit/engine.test.ts`, `tests/unit/store.test.ts`

```ts
export class Engine extends EventEmitter {
  constructor(opts: { initial: ShowState; now?: () => number })
  getShow(): ShowState; getList(id: string): ListState|undefined
  publicList(id): PublicList   // list without undo/redo
  dispatch(listId: string|null, cmd: Command): { ok: boolean; error?: string }
  tick(): void                  // called every 100 ms by main
  // events: 'list' (PublicList), 'lists' ({id,name}[]), 'settings' (AppSettings), 'changed' (ShowState) for persistence
}
```

- **List-level commands** go through `applyCommand`.
- **Show-level commands:**
  - `addList` returns `{ok, listId}`.
  - `removeList` refuses to remove the last list.
  - `setSettings` validates `controlPin` as /^\d{4}$/ or null.
- **Store:**
  - `loadShow(dir)` returns a ShowState. It parses with a zod `ShowFileSchema` (`{version:1, show}`).
    - On a parse failure: rename the file to `show.corrupt-<Date.now()>.json` and return a fresh show with one list, "List 1".
    - On a missing file: return the fresh show.
  - `createSaver(dir, delayMs=500)` returns `{save(show), flush()}`. It writes `show.json.tmp` and then calls `fs.renameSync` onto `show.json`. Undo/redo stacks are stripped before saving.
- **Tests:**
  - dispatch emits `list` with rev bumped;
  - tick with an expired hold emits once;
  - store round trip in a tmp dir;
  - a corrupt file is renamed and a fresh show returned;
  - the saver debounces: 3 saves within 100 ms give 1 write after flush.
- [ ] **Steps:** Write the tests, see them fail, implement, see them pass, and commit `feat: engine class and atomic store`.

## Task 9: Server (Fastify + Socket.IO + PIN)

**Files:** `src/server/server.ts`, `src/server/auth.ts`, `src/server/share.ts`, `src/server/assets.ts`, `tests/server/server.test.ts`

- **Startup:** `startServer({engine, port, webRoot, assetsDir, host='0.0.0.0'})`. Try port to port+9; on EADDRINUSE, try the next. Returns `{port, close()}`.
- **HTTP routes:**
  - Static `webRoot` at `/`, with an `index.html` fallback.
  - `GET /api/share` returns `{ips: string[], port}`.
  - `GET /assets/:file` serves from assetsDir; filenames must match `/^[a-f0-9]{16}\.(png|jpe?g|webp)$/`.
  - `GET /api/health` returns `{ok:true}`.
- **Socket.IO, per connection:**
  - Remote address from `socket.handshake.address`.
  - **`hello`:**
    - parse with HelloSchema; a failure acks `{ok:false,error:'bad hello'}`;
    - display role, or loopback: allowed;
    - otherwise, if `settings.controlPin` is set, it must match, via `PinGuard.check(ip, pin)`, which allows 5 failures per 60 s per IP and returns 'locked' after that;
    - on success, join `list:<id>` (the default is the first list, if the id is null or unknown) and ack `{ok:true, role, list: publicList, lists, settings, serverNow}`;
    - store the role on `socket.data`.
  - **`cmd`:**
    - a display role is rejected with `'forbidden'`;
    - parse with CmdEnvelopeSchema; then `engine.dispatch`; ack the result;
    - `setSettings` is only allowed from loopback, or the result is `'forbidden'`.
  - **`ping`:** ack `{t0, server: Date.now()}`.
  - **`subscribe {listId}`:** used when switching tabs. Leave the old room, join the new one, and ack the list.
  - **`asset:upload {name, dataBase64}`:** allowed for loopback or authorised control; at most 10 MB decoded; the type comes from magic bytes (PNG/JPEG/WebP); saved as `sha256(data).slice(0,16)+ext`; ack `{url:'/assets/…'}`.
- **Broadcasts from the engine:**
  - `list` is sent to `list:<id>` as `list:state`;
  - `lists` is sent to everyone as `show:lists`;
  - `settings` is sent to everyone.
- **Tests** (real server on an ephemeral port, socket.io-client):
  1. Hello as display gets the list.
  2. A cmd start from a control client makes a second client in the room receive `list:state` with a run.
  3. The display role cannot send a cmd.
  4. With a PIN set, a non-loopback control is refused and the correct PIN accepted. Simulate non-loopback by injecting `isLoopback` via an option `trustLoopback:false` in the test.
  5. After 5 wrong PINs the result is 'locked'.
  6. A ping returns server time.
  7. A bad asset filename gives a 404.
- [ ] **Steps:** Write the tests, see them fail, implement, see them pass, and commit `feat: fastify + socket.io server with PIN guard`.

## Task 10: Electron main, windows, IPC, preload

**Files:** `src/main/main.ts`, `src/main/windows.ts`, `src/main/ipc.ts`, `src/main/log.ts`, `src/preload/index.ts`

- **main.ts:**
  1. Single-instance lock.
  2. `app.whenReady`, then:
     - data dir `app.getPath('userData')`;
     - `loadShow`, then a new `Engine`;
     - the saver hooked to `changed`;
     - a `setInterval(engine.tick, 100)`.
  3. `startServer`, with webRoot `join(__dirname,'../web')`.
  4. `OutputManager` and `registerIpc`.
  5. Create the control window.
  6. On `before-quit`, flush the saver.
  7. Log through electron-log.
- **OutputManager:**
  - The base URL is `http://127.0.0.1:${port}/#`.
  - `control()` opens the main window at `/control?list=<firstId>`, 1400×860, with preload. On close, if any list has a running run, ask with a `dialog.showMessageBox` confirmation.
  - `toggleFullscreen(listId)`: one window. Use the display matching `settings.fullscreenDisplayId`, else the first non-primary, else primary. Options `{x,y,fullscreen:true,frame:false,backgroundColor:'#000'}`; URL `/display?list=<id>&output=fullscreen`.
  - `togglePresenter(listId)`: 420×220, frameless, `alwaysOnTop`, `setAlwaysOnTop(true,'screen-saver')`, `focusable:false`, `skipTaskbar:true`, `resizable:true`, transparent false, URL `/presenter?list=<id>`. Use the same window for all lists; switching retargets it.
  - `togglePreview(listId)`: 480×270, normal window with aspect ratio 16/9, URL `/display?list=<id>&output=preview`.
  - `status()` returns `{fullscreen, presenter, preview, ndi: {available, active, reason?}}` and is emitted to the control window through `webContents.send('outputs:status')`.
  - `displays()` returns `screen.getAllDisplays()` mapped to `{id,label,primary,bounds}`.
- **IPC (`ipc.ts`):** these handle:
  - `outputs:toggle (kind, listId)`, `outputs:status`, `outputs:displays`, `outputs:setDisplay(id)`;
  - `file:exportList(listId)`: a save dialog, then writing `{version:1,list}` JSON;
  - `file:exportCsv(listId)`: columns Cue, Name, Type, Duration, Start, End, Alert1, Alert2, End action;
  - `file:importList()`: an open dialog that returns the parsed JSON; the renderer then sends the `importList` cmd;
  - `app:info` → `{version, port}`.
- **Preload:**
  - `contextBridge.exposeInMainWorld('freecue', {outputs:{toggle,status,displays,setDisplay,onStatus}, files:{exportList,exportCsv,importList}, info})`.
  - Use `contextIsolation:true`, `sandbox:true` and `nodeIntegration:false` on all windows.
- [ ] **Steps:**
  1. Implement.
  2. Run `npm run build && npm start`. Expected: the control window loads the (still stub) web app from the server URL.
  3. Commit `feat: electron main, output windows, ipc`.

## Task 11: Web client core: socket hook, clock sync, router

**Files:** `src/web/main.tsx`, `src/web/App.tsx`, `src/web/api/socket.ts`, `src/web/api/clock.ts`, `src/web/styles/base.css`, `tests/ui/clock.test.ts`

- **clock.ts:**
  - `createClockSync(pingFn)` performs 5 pings, keeps the RTT-minimising samples, and takes `offset = server - (t0+t1)/2` as the median of the best 3. It re-syncs every 30 s.
  - `serverNow() = Date.now() + offset`.
  - `useNow()` is a rAF-driven state (≈60 fps, throttled to every 50 ms) returning `serverNow()`.
- **socket.ts:**
  - `useShow({listId, role})` returns `{status:'connecting'|'ok'|'pin'|'locked'|'offline', list, lists, settings, send(cmd)→Promise<{ok,error}>, switchList(id), submitPin(pin)}`.
  - The connection URL is `location.origin`. Store the PIN in sessionStorage. After a reconnect it re-sends hello automatically.
  - `status` becomes 'offline' 3 s after a disconnect.
- **App.tsx:**
  - Parses `location.hash` routes `#/control`, `#/display`, `#/presenter` plus query `list`, `output`, `pin`. The default is control.
  - Sets `document.title`.
- **Font:** bundle Inter from `@fontsource-variable/inter` (add the dependency).
- **Test:** the clock offset math with a fake ping (server 1000 ms ahead, RTT 20 ms) gives an offset within 1000±5.
- [ ] **Steps:** Implement, test, and commit `feat: web client socket + clock sync`.

## Task 12: Display screen

**Files:** `src/web/screens/display/Display.tsx`, `Display.css`, `tests/ui/display.test.tsx`

- **Inputs:** `useShow(role 'display')` and `useNow()`.
- **Active row:** `run.rowId`, else the cued row (shown idle), else none.
- **View:** `computeTimer` gives the view. The style colours come from `view.state`, or from `idle` when there is no run.
- **Overrides:**
  - `list.hidden` draws pure black;
  - `clockMode` draws a big `formatClock(now)`;
  - a clock-type row also shows the clock.
- **Layout:** CSS grid in a 16:9-agnostic, viewport-filling box.
  - **Top row:** the clock (left), the message bar (right; the message area wraps up to 2 lines), and the logo (right corner) if shown.
  - **Centre:** digits in `font-size: calc(min(28vw, 55vh) * size/100)`, with tabular numbers (`font-variant-numeric: tabular-nums`).
  - **Below the digits:** the name.
  - **Bottom:** the progress bar, 90% wide and 6vh tall, outlined. Fill colour `#4CAF50`; the used part is dark. Direction follows the style.
  - **Full message mode:** the message replaces the digits, auto-sized.
- **Digit text:** `formatTimer(view.displayMs, {alwaysShowHours, roundUp: countdown-like})`.
- **Background image:** an absolutely positioned layer under the content with the configured opacity.
- **Connection dot:** a red dot when `status==='offline'`; the timer keeps counting from the last state.
- **NDI:** with `output=ndi` and `style.ndiAlpha`, the background is transparent (and the html background transparent).
- **Tests** (render with a mocked `useShow` and `useNow`):
  - normal state renders white on black;
  - alert1 gives the root a `data-state="alert1"` and an orange background;
  - overtime text starts with `+`;
  - `hidden` renders no digits;
  - a full message replaces the digits.
- [ ] **Steps:** Write the tests, see them fail, implement, see them pass, and commit `feat: stage display screen`.

## Task 13: Control screen, command bar, timer tile, message bar

**Files:** `Control.tsx`, `MenuBar.tsx`, `CommandBar.tsx`, `TimerTile.tsx`, `MessageBar.tsx`, `Toasts.tsx`, `PinPrompt.tsx`, `control.css`

- **Layout:** the components stack vertically (MenuBar, CommandBar, MessageBar when open, CueGrid, OutputBar) and fill the viewport. The grid scrolls.
- **Visual style:**
  - light theme by default with a dark theme toggle (stored in localStorage);
  - system-ui with Inter;
  - group labels small caps-grey;
  - large 40 px icon buttons with labels below, using inline SVG icons (no icon library).
  - **Colours:** Start red `#E53935`, Stop grey, Pause blue `#1E88E5`, Restart blue, Set Next grey-green. Disabled buttons are at 40% opacity.
- **CommandBar groups:**
  - **CONTROLS:**
    - **Start:** enabled if there is a cued row or any runnable row. It is the "GO" for the cued row; if the run is paused, Start acts as resume.
    - **Stop**, **Restart:** enabled if there is a run.
    - **Pause:** enabled if there is a run. It toggles to Resume, highlighted, when paused.
    - **Set Next:** cues the selected row.
  - **The TimerTile:** black rounded box, 260×100, with the name, digits and a mini progress bar. Its background follows the state colour. Beside it: "Ends HH:MM:SS" (or "Ended …") and the live clock.
  - **CHANGE DURATION:** +1 min sends `adjust 60000` and −1 min sends `adjust -60000`.
  - **DISPLAY:** Hide toggles `toggleHidden` and Clock toggles `toggleClock`. They are highlighted when active.
  - **MESSAGE:** Edit toggles the message bar; Show toggles `showMessage`, yellow when visible.
- **MessageBar:**
  - The textarea commits `setMessage` on Enter (Shift+Enter adds a newline) and on blur.
  - Show and Clear buttons. Clear sends `setMessage ''` and `showMessage false`.
  - A Bar/Full segmented toggle.
- **MenuBar:**
  - **File:** New list (`addList`), Import list… (preload `importList` then the `importList` cmd; desktop only), Export list…, Export CSV…
  - **Edit:** Undo and Redo.
  - **New timer:** the seven types.
  - **Options:** Auto schedule (checkbox), Schedule start…, Preferences…
  - **Right side:** a connection dot, the list name, a Share button and a theme toggle.
  - Menus are simple dropdowns that close on outside click or Esc.
- **Toasts:** a failed command ack shows a red toast with the error for 4 s. While offline, a "Reconnecting…" banner shows and the buttons are disabled.
- **PinPrompt:** shown when `status==='pin'` or `'locked'`: a 4-digit input and Submit. Locked shows "Too many attempts, wait a minute".
- [ ] **Steps:**
  1. Write a UI test: clicking Start sends `{type:'start'}`; Pause when paused shows "Resume"; Show is yellow when the message is visible.
  2. Implement.
  3. See the tests pass.
  4. Commit `feat: control screen command bar and message bar`.

## Task 14: Cue grid, inline editing, dialogs, context menu, shortcuts

**Files:** `CueGrid.tsx`, `CellEditor.tsx`, `RowDialog.tsx`, `ContextMenu.tsx`, `useShortcuts.ts`, `grid.css`, `tests/ui/grid.test.tsx`

- **Columns:** handle, edit, Cue, Name, Start, Duration, End, Counter, Type, Alert1, Alert2, End action.
- **Cell contents:**
  - Start and End come from `planSchedule` when autoSchedule is on.
  - For the running row, Start shows the actual start and End shows `endsAt`.
  - For endtime rows, End shows the `endTime`.
  - Counter shows the live formatted value for the running row only.
  - N/A cells (by type) get the class `na` (hatched background): text rows have everything N/A except Cue, Name and Type; spacer rows have everything N/A; stopwatch and clock rows have Duration, Alert1, Alert2 and End action N/A.
- **Row classes:** `running` (red-orange `#F4511E`, white bold), `cued` (`#D5E8D4`), `selected` (blue outline). Clicking a row selects it; Ctrl-click adds to the selection and Shift-click selects a range.
- **Inline edit:**
  - Double-click a cell, or press Enter on the focused cell, to edit.
  - Text inputs: Cue and Name.
  - Duration and alerts go through `parseDuration`; invalid input shows a red border and doesn't commit.
  - Endtime End goes through `parseTimeOfDay`.
  - Type and End action are selects.
  - Enter or blur commits `updateRow`. Esc cancels.
- **Reorder:** drag the handle (native HTML5 DnD); dropping sends `moveRow`.
- **RowDialog** (New and Edit):
  - Type, Cue, Name, Duration (h:mm:ss input), End time (endtime rows), Alert 1 and Alert 2 (each an enable checkbox plus mm:ss), End action, and Duplicates (New only, 1–50).
  - Insert sends `addRow` N times after the selected row. Save sends `updateRow`.
- **ContextMenu (right-click on a row):** Edit… (F2), Duplicate, Delete (Del), Move up, Move down, Set as next, then New Countdown … New Spacer (Alt+1–7).
- **Empty state:** a dashed circle with "+" and "Click here to add a timer", which opens RowDialog. With rows present, a round "+" button under the grid opens it.
- **useShortcuts:** bound on window, and ignored when the target is an input, textarea or select, unless the key is Esc.
  - Space → start (resume if paused); Shift+Space → pause or resume; Alt+R → restart; Ctrl+Enter → stop.
  - Ctrl+B → toggleHidden.
  - Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z → undo and redo.
  - Del → deleteRows on the selection.
  - Alt+1…7 → addRow of that type after the selection.
  - F2 or Enter → edit dialog for the focused row.
  - ArrowUp/Down move the selection.
  - Alt+Click a row → setNext.
- **Tests:**
  - editing the Duration cell to "5:00" sends updateRow with durationMs 300000;
  - typing "abc" does not send;
  - the running row has the class `running`;
  - Space sends start;
  - Del sends deleteRows with the selected ids;
  - a text row's Duration cell has `na`.
- [ ] **Steps:** Write the tests, see them fail, implement, see them pass, and commit `feat: cue grid editing, dialogs, shortcuts`.

## Task 15: Output bar, list tabs, share panel (QR), preferences

**Files:** `OutputBar.tsx`, `SharePanel.tsx`, `Preferences.tsx`, `tests/ui/prefs.test.tsx`

- **OutputBar:**
  - Rendered only if `window.freecue` exists.
  - **Tabs:** one per list, plus a "+" tab. Double-clicking a tab renames it (`renameList`); right-clicking it offers Remove (with a confirm dialog in the page, not window.confirm). Switching tabs calls `switchList` and updates the hash `list` param.
  - **Toggles:** Presenter, Preview, Fullscreen and NDI (disabled, with a title tooltip giving the reason, if unavailable). Pressed state comes from `outputs.onStatus`.
  - **Fullscreen monitor:** a select fed by `outputs.displays()`.
- **SharePanel:**
  - Opened from the menu-bar Share button. It fetches `/api/share`.
  - For each IP, it shows two cards, LAN Display and LAN Control. Each card has the URL (`http://ip:port/#/display?list=<id>`), Copy, a QR code (from `qrcode` `toDataURL`, enlarged on click) and Open in browser.
  - The Control card says "Anyone on your network with this link can control the show" and, if a PIN is set, "A PIN is required".
- **Preferences:** a modal with tabs.
  - **General:** clock 24 h, clock seconds, always show hours.
  - **Colours:** six rows (Normal, Idle, Paused, Alert 1, Alert 2, Overtime), each with background and digit colour inputs.
  - **Layout:** font select, bold, size sliders (digits, name, clock), show toggles (clock, name, progress, message, logo), progress direction.
  - **Images:** logo and background upload via `<input type=file>`, then base64, then `asset:upload`, then `setStyle`. A Remove button and a background opacity slider.
  - **Network:** control PIN (4 digits, with a Set and a Clear button) and the port (read-only, showing the current value).
  - **Output:** the NDI transparent background toggle.
  - A live preview (iframe `#/display?list=<id>&output=preview`) sits on the right of the Colours, Layout and Images tabs. Every change sends `setStyle` immediately.
- **Test:** changing the Alert 1 bg colour input sends setStyle `{colors:{alert1:{bg:'#123456'}}}`.
- [ ] **Steps:** Write the test, see it fail, implement, see it pass, and commit `feat: output bar, share panel with QR, preferences`.

## Task 16: Presenter screen

**Files:** `src/web/screens/presenter/Presenter.tsx`, `presenter.css`

- **Timer panel:** fills the window and reuses the display's digit and progress rendering. Extract `<TimerFace view style size>` from Display into `src/web/components/TimerFace.tsx` and use it in Display, Presenter and TimerTile. Refactor Task 12 accordingly; its tests must still pass.
- **Controls strip:** shown on hover over the top 45% of the window, or always when the window is taller than 300 px.
  - Presets 10, 20, 30, 40 and 50: each sends `updateRow` on the target (the running row if it is countdown-like, else the cued row; if there is neither, `addRow` a countdown) with `durationMs` = N min, then `start` that row.
  - Start, Stop, Pause and ±1 min.
  - The strip area has `-webkit-app-region: drag`; the buttons have `no-drag`.
- [ ] **Steps:** Implement, add a UI test (clicking preset 20 sends updateRow 1 200 000 then start), and commit `feat: presenter window screen`.

## Task 17: NDI output

**Files:** `src/main/ndi.ts`, `tests/unit/ndi.test.ts`

- **`NdiOutput` class:**
  - `probe()` → `{available, reason?}`. It tries a dynamic `import('@stagetimerio/grandiose')` and then `send` capability; any failure gives `{available:false, reason}`. Cache the result.
  - **`start(listId, name)`:**
    1. Create an offscreen `BrowserWindow({show:false, width:1920, height:1080, webPreferences:{offscreen:true, backgroundThrottling:false}, transparent:true})`.
    2. Call `webContents.setFrameRate(30)`.
    3. Load `/display?list=<id>&output=ndi`.
    4. Create `sender = await grandiose.send({name:'FreeCue - '+name, clockVideo:false})`.
    5. In the `paint` handler (`image.getBitmap()`, BGRA on Windows), take the size via `image.getSize()`, then send `sender.video({xres, yres, frameRateN:30, frameRateD:1, fourCC:FOURCC_BGRA, pictureAspectRatio:xres/yres, frameFormatType:FORMAT_TYPE_PROGRESSIVE, lineStrideBytes:xres*4, data:Buffer.from(bitmap)})`.
    6. Drop frames while a send is in flight (a busy flag).
  - **Repaint:** the display route keeps repainting every second; the clock and digits change. Also call `invalidate()` on a 1 s interval to guarantee a frame for receivers when nothing moves.
  - **`stop()`:** destroys the window and the sender. Exposes `active`.
- **Tests:**
  - unit-test the frame→video-args mapping as a pure helper `toNdiFrame(bitmap, size)`;
  - check that `probe` returns unavailable when the import throws (inject the importer).
- **Wiring:** into OutputManager status and toggle.
- [ ] **Steps:** Implement and test. Then do the manual check: run the app, toggle NDI, and confirm with grandiose `find()` from a node script that the source "FreeCue - List 1" is discoverable, and receive one frame of the expected size. Commit `feat: NDI output via offscreen rendering`.

## Task 18: E2E smoke, packaging, README

**Files:** `tests/e2e/smoke.mjs`, `electron-builder.yml`, `README.md`, `build/icon.ico`

- **E2E smoke (Node script, `npm run e2e`):**
  1. Start the server headless: a small `scripts/serve.ts` that builds an Engine with a temp dir and calls `startServer`. Run it after the web build.
  2. Launch `chrome-headless-shell` with `--remote-debugging-port`, then `connectOverCDP`. Follow the memory workaround and fall back to `chromium.launch()` if it works.
  3. Open the control page and add a 0:05 countdown with alert1 0:03 and alert2 0:01 through the UI.
  4. Open the display page in a second page and press Space on control.
  5. Assert that within 3 s the display `data-state` becomes `alert1`, then `alert2`, then `idle`/`alert2` at hold.
  6. Show a message and assert the display text contains it.
  7. Open a second control page, click Pause, and assert the first page shows "Resume".
- **electron-builder.yml:**
  - appId `app.freecue`, productName `FreeCue`;
  - win target `nsis`, x64;
  - `files: out/**`, `asarUnpack: node_modules/@stagetimerio/grandiose/**`;
  - the NSIS installer is per-user, with `oneClick:false` and `allowToChangeInstallationDirectory:true`.
- **Icon:** generate a simple icon (a green hourglass-free "F" timer glyph) as SVG, then convert it to .ico with `png-to-ico` (dev dependency) from a 256 PNG rendered by Electron's `nativeImage`. Or keep it simpler: a committed PNG and electron-builder's own conversion.
- **README:** what FreeCue is, features, how to run (`npm i`, `npm run dev`), build (`npm run dist`), LAN usage, the NDI note (the NDI runtime is included via grandiose, and "NDI® is a registered trademark of Vizrt NDI AB"), and the licence.
- [ ] **Steps:**
  1. Implement.
  2. Run `npm run dist`. Expected: `dist/FreeCue Setup <ver>.exe`.
  3. Install and smoke it: the app launches, Fullscreen opens on the second monitor, Presenter floats and doesn't take focus, the LAN URL works from Chrome.
  4. Commit `chore: e2e smoke, packaging, readme`.

## Task 19: Final verification and review

- [ ] Run `npm run typecheck && npm run lint && npm test && npm run e2e`. All must pass.
- [ ] Opus adversarial review of the whole diff against the spec, read-only. Fold in the findings.
- [ ] Update `README.md` with known limitations (Windows-only build, NDI test status).
- [ ] Commit `chore: phase 1 complete`.

---

## Self-review notes

- **Spec coverage:**
  - Timer types, alerts and end actions: Tasks 3 and 7.
  - Controls: Tasks 7 and 13.
  - Grid, editing, undo and shortcuts: Tasks 7 and 14.
  - Auto Schedule: Tasks 5 and 14.
  - Lists as tabs: Tasks 8 and 15.
  - Message: Tasks 7, 12 and 13.
  - Styling essentials: Tasks 2, 12 and 15.
  - Outputs: Tasks 10, 16 and 17 (NDI).
  - LAN, PIN and QR: Tasks 9 and 15.
  - Persistence, import and export: Tasks 8 and 10.
  - Packaging: Task 18.
- **Deviation from spec:** the `Run` type gains `ended?` and `overtimeNotified?` fields (Tasks 3 and 7). The spec's "hold shows alert2 or overtime colour" is implemented in the timing state priority.
- **Type consistency:** `computeTimer`/`TimerView` are used in Tasks 7, 12, 13, 14 and 16; `applyCommand`/`tickList` in Task 8; `planSchedule` in Task 14.

---

## Amendments from the Opus plan review (2026-12-15). These override the tasks above.

1. **Auth: a launch token, not loopback trust.**
   - Main generates a random 32-byte token at each launch. The preload exposes it to the windows it creates (`window.freecue.token`, delivered via `additionalArguments`).
   - `hello {token}` with the correct token is "desktop" (full rights). Every other control/presenter client needs the PIN, if one is set.
   - Socket.IO `allowRequest` rejects a request when an `Origin` header is present and its host:port differs from the `Host` header. This blocks cross-site pages on the operator PC.
   - `setSettings` and asset upload are desktop-token only.
   - Changing the PIN disconnects all non-desktop control sockets.
   - PinGuard: 5 failures per IP per minute, and 20 failures globally per minute.
   - `isLoopback` (accepting `127.0.0.0/8`, `::1` and `::ffff:127.x`) is kept only for the e2e harness and is unit-tested.
2. **One adjust convention.**
   - `adjust {ms}`: positive means more time remaining, for all types. Implementation: `run.adjustMs -= ms`.
   - Elapsed: `(pausedAt ?? now) - startedAt - accumulatedPauseMs + adjustMs`.
   - Countdown and Count Up: `remaining = duration - elapsed`.
   - End Time: `remaining = scheduledEndAt - (pausedAt ?? now) - adjustMs`.
   - `endsAt`: `startedAt + accumulatedPauseMs - adjustMs + duration` for duration types, and `scheduledEndAt - adjustMs` for endtime.
   - Tests cover +1 min on countdown, countup and endtime. Each must give remaining +60 s and `endsAt` +60 s.
3. **Held runs are not paused.**
   - `isPaused(run) = run.pausedAt != null && !run.ended`.
   - Start or Space with an ended run starts `nextRowId`. Resume is only valid when `isPaused`.
   - The Pause button reads "Resume" only when `isPaused`.
4. **Cue integrity.**
   - After every row change (add, delete, move, duplicate, update, undo, redo, import), call `recomputeCue(list)`:
     - if `nextRowId` is missing or not runnable, it becomes `nextRunnable(rows, run?.rowId ?? null)`;
     - with no run, it becomes the first runnable row.
   - `start` with no rowId: if there is a run and no cued row, return the error `'end of list'`.
5. **Editing the running row.**
   - If `type` changes on the running row, the run is cleared (stop) and the row stays cued.
   - If `endTime` changes on a running endtime row, re-resolve `scheduledEndAt` from `run.startedAt`.
   - If `durationMs` changes on a running row, apply it live. No special case is needed.
6. **`importList`.**
   - Replaces the rows (with new ids), style, autoSchedule and scheduleStart.
   - Sets the run to null and recomputes the cue.
   - Clears the undo/redo stacks. It is not undoable, and this is documented in the UI tooltip.
7. **`resolveEndTime(hhmmss, ref)`.** Returns the occurrence nearest to `ref` within (−12 h, +12 h]. A just-passed time therefore gives overtime, not a 24 h countdown. Tests cover across midnight both ways and the 5 s-late case.
8. **Assets.**
   - Upload is `POST /api/assets`. Auth is the `x-freecue-token` header (desktop) or `x-freecue-pin` + an authorised IP. Body is the raw image bytes, with `bodyLimit` 12 MB.
   - The image type comes from magic bytes.
   - Served with `X-Content-Type-Options: nosniff` and `Cache-Control: max-age=31536000, immutable`.
   - Socket.IO `maxHttpBufferSize` stays at the 1 MB default.
9. **Entry paths.** `src/main/index.ts` builds to `out/main/index.js`, and `src/preload/index.ts` builds to `out/preload/index.js`. The renderer root is `src/web`, with outDir `out/web`.
10. **Dev mode.**
    - Fastify always runs on port 4410 (or the next free one).
    - In dev (`ELECTRON_RENDERER_URL` set), windows load the Vite URL plus the hash route. The Vite server proxies `/socket.io` (`ws:true`), `/api` and `/assets` to `http://127.0.0.1:4410`.
    - The web client always connects to `location.origin`.
11. **NDI.**
    - The spike runs right after Task 10. Module status: compiles under Node 24, `grandiose.node` and `Processing.NDI.Lib.x64.dll` are present.
    - One `NdiOutput` per list (`Map<listId, NdiOutput>`). The source name follows list renames: restart the sender on rename.
    - Paint events only store the latest frame (`image.toBitmap()`). A 30 fps timer sends the latest frame with `clockVideo:true`.
    - fourCC is `BGRX` unless `style.ndiAlpha`, in which case it is `BGRA`. Chromium alpha is premultiplied; this is documented, and NDI accepts it in practice.
    - Force a 1920×1080 bitmap by checking `getSize()` on the first paint and resizing the window by `1/scaleFactor` if it differs.
    - Packaging uses `asarUnpack: ["**/node_modules/@stagetimerio/grandiose/**"]`, which covers the DLL.
12. **Focus.**
    - Fullscreen is created with `show:false` and the target display's bounds. Then `setFullScreen(true)`, `showInactive()`, and focus goes back to the control window.
    - Presenter and Preview use `showInactive()`.
    - Esc in the fullscreen display window closes it, via an IPC `outputs:closeSelf`; focus is then given back.
13. **Windows Firewall.** The Share panel shows a note: "If other devices can't connect, allow FreeCue through Windows Defender Firewall (Private networks)". Windows also prompts on the first bind.
14. **Atomic save on this machine.** Rename uses a retry with backoff (10 tries, 100 ms apart). On final failure, emit `persistError`, which becomes a warning toast.
15. **Dispatch results.** `dispatch` returns `{ok, error?, id?}`. addRow and duplicateRow return the new row id; addList returns the list id.
16. **E2E harness.**
    - `scripts/serve.ts` runs via `tsx` (dev dependency) and ticks every 100 ms.
    - The e2e test uses CDP against the `chrome-headless-shell.exe` found under `%LOCALAPPDATA%/ms-playwright`; install it with `npx playwright install chromium-headless-shell` if missing.
    - There is no `chromium.launch()` fallback.
17. **Timing order fix.** Idle (no run, or a row that isn't the run row) is decided before paused. The engine tick uses an arrow function.
18. **Time zone.**
    - The `hello` ack and the `settings` broadcast carry `serverUtcOffsetMin`.
    - Every wall-clock format (clock, Start/End, Ends) and `planSchedule`/`resolveEndTime` take an explicit `offsetMin`, so all devices show venue time.
    - The engine passes its own offset.
19. **Removing a list.** Sockets in its room are moved to the first list (`list:moved` event, which the client follows). Outputs bound to it are retargeted, and its NDI stream stops.
20. **Client prediction.**
    - For hold rows, the display clamps remaining at 0 with state alert2/overtime and no "+".
    - For startNext rows, the display shows 0:00 until the next state arrives, with no flash of "+".
    - Repeat requires a duration of at least 1 s, and catches up `floor(overrun/duration)+1` periods.
21. **Spec items with no task, now assigned:**
    - **Task 2 / Task 12:** style `hideLeadingZeros` (default true).
    - **Task 10:**
      - reload a window after its renderer crashes (`render-process-gone`, then `reload`);
      - when the port is busy after 10 tries, show a `dialog.showErrorBox` and quit;
      - forward the persistence toast via the `persistError` socket broadcast.
    - **Task 13:** a "Schedule start…" dialog with a time input.
    - **Task 18:** an Electron smoke test (Playwright `_electron` is avoided because launch hangs here). Instead, launch the built app with `--remote-debugging-port=9333`, connect over CDP, and assert that the control page renders and that the output toggles change the window count via `window.freecue.outputs.status()`.
    - Count Up past its duration keeps showing elapsed without "+", in the overtime colour. This is a deliberate choice that matches CueTimer.
22. **Repeat semantics.** The spec text "startedAt += duration" is superseded by amendment 20: advance by whole periods.
23. **Vitest.** Use per-file `// @vitest-environment jsdom` in `tests/ui`.

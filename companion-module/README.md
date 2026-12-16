# companion-module-freecue

A [Bitfocus Companion](https://bitfocus.io/companion) module for FreeCue. Buttons control the timer over FreeCue's HTTP API. The live state (timer, colours, cue names, outputs) comes over FreeCue's Socket.IO feed, and the module counts the timer down locally, so variables update about every 250 ms.

> **Status: not yet verified inside a running Companion instance.** The unit tests pass. The connection, actions and variables were also exercised against a real headless FreeCue server (`npm run serve` in the app repo), but nobody has loaded the module into Companion and pressed a button yet. Expect to find rough edges the first time it runs there.

It is built on `@companion-module/base` 2.1, which needs **Companion 5.0 or later**. Companion 4.3 only supports base 2.0, and earlier versions only 1.x.

## FreeCue settings

1. In FreeCue open **Preferences → Integrations**.
2. Turn on the **HTTP API**.
3. Copy the **API key**. You will paste it into Companion.
4. Note the port FreeCue uses for remote access: 4410 unless you changed it.

Without the key the module still shows the timer (the state feed needs no key), but every button fails and the connection shows "bad config".

## Load it in Companion as a developer module

1. Install the dependencies once:

   ```sh
   cd companion-module
   npm install
   ```

2. In Companion's launcher window click the cog (advanced settings) and set the **Developer modules path** to the folder that *contains* this module: the FreeCue repo root, for example `C:\Users\you\repos\FreeCue`. Companion scans each subfolder of that path for a `companion/manifest.json`, so it finds `companion-module/`.
3. Start (or restart) Companion. In **Connections**, add **FreeCue**. Developer modules are marked as such in the list.
4. In the connection settings set:
   - **Host**: the computer running FreeCue: `127.0.0.1` on the same machine, otherwise its LAN IP address or computer name. FreeCue rejects other names, such as DNS aliases or VPN names, as a DNS-rebinding guard;
   - **Port**: 4410;
   - **API key**: from FreeCue.
5. Open **Presets → FreeCue** and drag the Start, Stop, Pause, ±1 min and Timer display buttons onto a page.

Companion reloads a developer module when its files change. Check the connection's log (the "debug" button on the connection) if something does not work.

The presets and the examples below use the variable prefix `freecue`. That is the connection label Companion gives the first FreeCue connection. If you rename the connection, use the new label in `$(label:display)`.

## What it does

**Actions:** Start, Stop, Pause / resume (pauses if running, resumes if paused), Restart, +1 min, −1 min, Add / remove minutes (option), Speed +5%, Speed −5%, Hide / show timer, Clock mode, Message show / hide / toggle, Message: set text and show (option), Start cue (option), Set next cue (option), Next cue, Previous cue, Toggle output (fullscreen, presenter, preview, NDI).

- "Start cue" and "Set next cue" match the text against the **Cue** column first, then against the row id.
- "Toggle output" only works when FreeCue runs as the desktop app; the headless server answers "outputs unavailable".

**Feedbacks (boolean):** Timer running, Timer paused, Timer in alert 1, Timer in alert 2, Timer in overtime, Timer hidden, Message visible, Automatic message showing, Output open (dropdown), Timer state is (dropdown).

**Variables:** `display`, `remaining` (h:mm:ss), `elapsed`, `state`, `phase`, `cue`, `name`, `next_cue`, `next_name`, `list_name`, `message`, `auto_message`, `screen_message`, `speed`.

- In clock mode, or on a clock row, `display` shows the venue time of day, as the outputs do.
- If the connection drops, the variables keep counting from the last known state, so a button still turns red at overtime. The connection status shows the drop.

**Presets:** Start, Stop, Pause, +1 min, −1 min, and a Timer display button showing `$(freecue:display)`. Its background turns orange (#FF8C00) in alert 1 and red (#E8240C) in alert 2 and overtime.

## How it talks to FreeCue

- **Actions:** `POST /api/v1/command` with `{ listId?, cmd }` and `Authorization: Bearer <key>`. The module sends `listId` only for commands that depend on its own view of the list: start or cue by cue (row ids), message toggle and pause/resume. Everything else acts on FreeCue's active list.
- **State:** Socket.IO (`transports: ['websocket']`) on the same host and port. The module:
  - says `hello` as a `display` client;
  - listens for `list:state`, `settings` and `show:lists`;
  - sends `subscribe` whenever `settings.activeListId` changes, so it always follows the active list.
- **Clock:** the `clock` event measures the offset between Companion's clock and FreeCue's. Five round trips are taken, the shortest one is kept, and the measurement repeats every minute.
- **Status:**
  - Connecting, Disconnected or ConnectionFailure come from the socket.
  - Once connected, a `GET /api/v1/status` checks the key: a wrong key shows AuthenticationFailure, and an API that is turned off shows BadConfig.
  - FreeCue's `settings` events trigger a fresh key check, so turning the API on or regenerating the key updates the status.
  - Socket.IO reconnects automatically.

## Development

```sh
npm install
npm test          # node --test: action → HTTP request mapping, variables, feedbacks, feed, status, manifest
npm run vendor    # rebuild src/vendor/freecue-timing.js from the app's src/shared
```

`src/vendor/freecue-timing.js` is generated with esbuild from the app's `src/shared/view.ts`, `timing.ts` and `format.ts`, and committed. That way the module computes the timer exactly as FreeCue's outputs do and needs nothing from the app at runtime. Re-run `npm run vendor` whenever those files change. The script uses esbuild from the app repo's `node_modules` (or a local devDependency if you add one).

| File | Role |
| --- | --- |
| `src/main.js` | the `InstanceBase` subclass: wiring, status, 250 ms ticker |
| `src/actions.js` | action definitions; `buildAction()` maps options plus state to a command envelope |
| `src/api.js` | HTTP client (fetch injected for tests) |
| `src/feed.js` | Socket.IO feed: hello, follow the active list, clock offset |
| `src/variables.js` | variable values from a list at a given server time |
| `src/feedbacks.js` | boolean feedbacks |
| `src/presets.js` | presets |
| `src/status.js` | connection status from the socket and API states |
| `companion/manifest.json`, `companion/HELP.md` | what Companion reads |

To build a distributable package later, add `@companion-module/tools` as a devDependency and run `companion-module-build`. That has not been set up or tried yet.

## FreeCue

Controls [FreeCue](https://github.com/patt-rick/free-cue), the free stage timer, and shows its live timer on your buttons.

### Setup in FreeCue

1. Open **Preferences → Integrations**.
2. Turn on the **HTTP API** and copy the **API key**.
3. Note the port FreeCue uses for remote access (4410 unless changed).

### Configuration

- **Host**: the computer running FreeCue: `127.0.0.1` on this machine, otherwise its IP address or computer name (FreeCue rejects other names).
- **Port**: 4410 by default.
- **API key**: the key from step 2. Without it the module still shows the timer, but buttons cannot control FreeCue.

The module always follows the list that is active in FreeCue.

### Actions

Start, Stop, Pause / resume, Restart, +1 min, −1 min, Add / remove minutes, Speed +5%, Speed −5%, Hide / show timer, Clock mode, Message show / hide / toggle, Message: set text and show, Start cue, Set next cue, Next cue, Previous cue, Toggle output (fullscreen, presenter, preview, NDI; desktop app only).

"Start cue" and "Set next cue" match the **Cue** column (for example `3` or `A2`); a row id also works.

### Feedbacks

Timer running, Timer paused, Timer in alert 1, Timer in alert 2, Timer in overtime, Timer hidden, Message visible, Output open, Timer state is.

### Variables

| Variable | Value |
| --- | --- |
| `$(freecue:display)` | the timer as the outputs show it (`4:59`, `+0:12`; the time of day in clock mode) |
| `$(freecue:remaining)` | time left, h:mm:ss (`-` when overtime) |
| `$(freecue:elapsed)` | time used, h:mm:ss |
| `$(freecue:state)` | idle, normal, alert1, alert2, overtime, paused |
| `$(freecue:phase)` | idle, running, paused, ended |
| `$(freecue:cue)`, `$(freecue:name)` | the running row |
| `$(freecue:next_cue)`, `$(freecue:next_name)` | the cued row |
| `$(freecue:list_name)` | the followed list |
| `$(freecue:message)` | the message text |
| `$(freecue:speed)` | counter speed, percent |

If you rename the connection, replace `freecue` with the new name.

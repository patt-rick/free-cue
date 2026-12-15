// Action definitions. Each `build(options, list)` turns option values plus the followed list (a PublicList,
// or null before the first state arrives) into a command envelope `{ cmd, listId? }` for
// POST /api/v1/command, or `{ skip: reason }` when there is nothing to send.
// `listId` is only set when the command depends on this module's view of the list (row ids, toggles),
// so a stale view can never act on a different list's rows; everything else acts on FreeCue's active list.

export const OUTPUT_CHOICES = [
  { id: 'fullscreen', label: 'Fullscreen' },
  { id: 'presenter', label: 'Presenter' },
  { id: 'preview', label: 'Preview' },
  { id: 'ndi', label: 'NDI' },
]
const OUTPUT_IDS = new Set(OUTPUT_CHOICES.map((c) => c.id))

const MAX_ADJUST_MS = 99 * 3_600_000

/** A row id for a cue label (exact match on `rows[].cue`, then on the row id), as FreeCue's OSC map does. */
export function findRowByCue(list, key) {
  const k = String(key ?? '').trim()
  if (!list || !k) return undefined
  return (list.rows.find((r) => r.cue === k) ?? list.rows.find((r) => r.id === k))?.id
}

/** Timer phase of the followed list, without the clock: enough to choose pause or resume. */
export function runPhase(list) {
  const run = list?.run
  if (!run) return 'idle'
  if (run.ended) return 'ended'
  return run.pausedAt != null ? 'paused' : 'running'
}

const cmd = (c) => () => ({ cmd: c })

const cueOption = {
  id: 'cue',
  type: 'textinput',
  label: 'Cue',
  default: '',
  useVariables: true,
  tooltip: 'The Cue column label (e.g. "3" or "A2"); a row id also works',
}

export const ACTIONS = {
  start: { name: 'Start', options: [], build: cmd({ type: 'start' }) },
  stop: { name: 'Stop', options: [], build: cmd({ type: 'stop' }) },
  pause_resume: {
    name: 'Pause / resume',
    description: 'Pauses a running timer, resumes a paused one',
    options: [],
    build: (_o, list) => {
      const phase = runPhase(list)
      if (phase === 'running') return { cmd: { type: 'pause' }, listId: list.id }
      if (phase === 'paused') return { cmd: { type: 'resume' }, listId: list.id }
      return { skip: list ? 'no timer is running or paused' : 'no state from FreeCue yet' }
    },
  },
  restart: { name: 'Restart', options: [], build: cmd({ type: 'restart' }) },
  plus_1min: { name: '+1 min', options: [], build: cmd({ type: 'adjust', ms: 60_000 }) },
  minus_1min: { name: '−1 min', options: [], build: cmd({ type: 'adjust', ms: -60_000 }) },
  adjust_minutes: {
    name: 'Add / remove minutes',
    options: [
      {
        id: 'minutes',
        type: 'number',
        label: 'Minutes (negative removes time)',
        default: 5,
        min: -600,
        max: 600,
        step: 1,
      },
    ],
    build: (o) => {
      const minutes = Number(o.minutes)
      if (!Number.isFinite(minutes) || minutes === 0) return { skip: 'minutes must be a non-zero number' }
      const ms = Math.max(-MAX_ADJUST_MS, Math.min(MAX_ADJUST_MS, Math.round(minutes * 60_000)))
      return { cmd: { type: 'adjust', ms } }
    },
  },
  speed_up: { name: 'Speed +5%', options: [], build: cmd({ type: 'adjustSpeed', delta: 5 }) },
  speed_down: { name: 'Speed −5%', options: [], build: cmd({ type: 'adjustSpeed', delta: -5 }) },
  hide_toggle: { name: 'Hide / show timer (toggle)', options: [], build: cmd({ type: 'toggleHidden' }) },
  clock_toggle: { name: 'Clock mode (toggle)', options: [], build: cmd({ type: 'toggleClock' }) },
  message_visibility: {
    name: 'Message: show / hide / toggle',
    options: [
      {
        id: 'mode',
        type: 'dropdown',
        label: 'Mode',
        default: 'toggle',
        choices: [
          { id: 'show', label: 'Show' },
          { id: 'hide', label: 'Hide' },
          { id: 'toggle', label: 'Toggle' },
        ],
      },
    ],
    build: (o, list) => {
      if (o.mode === 'show') return { cmd: { type: 'showMessage', visible: true } }
      if (o.mode === 'hide') return { cmd: { type: 'showMessage', visible: false } }
      if (!list) return { skip: 'no state from FreeCue yet' }
      return { cmd: { type: 'showMessage', visible: !list.message?.visible }, listId: list.id }
    },
  },
  message_text: {
    name: 'Message: set text and show',
    options: [
      { id: 'text', type: 'textinput', label: 'Text', default: '', useVariables: true, multiline: true },
    ],
    build: (o) => {
      const text = String(o.text ?? '').trim()
      if (!text) return { skip: 'message text is empty' }
      return { cmd: { type: 'showMessageText', text: text.slice(0, 500) } }
    },
  },
  start_cue: {
    name: 'Start cue',
    description: 'Starts the row whose Cue matches',
    options: [cueOption],
    build: (o, list) => {
      if (!list) return { skip: 'no state from FreeCue yet' }
      const rowId = findRowByCue(list, o.cue)
      if (!rowId) return { skip: `no cue "${o.cue}" in ${list.name}` }
      return { cmd: { type: 'start', rowId }, listId: list.id }
    },
  },
  next_cue_set: {
    name: 'Set next cue',
    description: 'Cues the row whose Cue matches, without starting it',
    options: [cueOption],
    build: (o, list) => {
      if (!list) return { skip: 'no state from FreeCue yet' }
      const rowId = findRowByCue(list, o.cue)
      if (!rowId) return { skip: `no cue "${o.cue}" in ${list.name}` }
      return { cmd: { type: 'setNext', rowId }, listId: list.id }
    },
  },
  next: { name: 'Next cue', options: [], build: cmd({ type: 'moveNext', dir: 1 }) },
  previous: { name: 'Previous cue', options: [], build: cmd({ type: 'moveNext', dir: -1 }) },
  output_toggle: {
    name: 'Toggle output',
    description: 'Opens or closes a FreeCue output window (desktop app only)',
    options: [{ id: 'kind', type: 'dropdown', label: 'Output', default: 'fullscreen', choices: OUTPUT_CHOICES }],
    build: (o) => {
      if (!OUTPUT_IDS.has(o.kind)) return { skip: `unknown output "${o.kind}"` }
      return { cmd: { type: 'toggleOutput', kind: o.kind } }
    },
  },
}

/** Build the envelope for an action id. Unknown ids are skipped. */
export function buildAction(actionId, options, list) {
  const def = ACTIONS[actionId]
  if (!def) return { skip: `unknown action ${actionId}` }
  return def.build(options ?? {}, list ?? null)
}

/**
 * Companion action definitions.
 * @param {{ getList: () => object | null, sendCommand: (env: object) => Promise<unknown>, log: (level: string, msg: string) => void }} ctx
 */
export function actionDefinitions(ctx) {
  const defs = {}
  for (const [id, def] of Object.entries(ACTIONS)) {
    defs[id] = {
      name: def.name,
      description: def.description,
      options: def.options,
      callback: async (event) => {
        const env = buildAction(id, event.options, ctx.getList())
        if (env.skip) {
          ctx.log('warn', `${def.name}: ${env.skip}`)
          return
        }
        await ctx.sendCommand(env)
      },
    }
  }
  return defs
}

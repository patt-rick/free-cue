// Variable values computed locally from the followed list, the same way FreeCue's outputs compute them.
import { activeView, autoMessageOf, formatClock, timerText } from './vendor/freecue-timing.js'

export const VARIABLE_DEFINITIONS = {
  display: { name: 'Timer as shown on the outputs (e.g. 4:59, +0:12; the time of day in clock mode)' },
  remaining: { name: 'Remaining time, h:mm:ss (- when overtime)' },
  elapsed: { name: 'Elapsed time, h:mm:ss' },
  state: { name: 'Timer state: idle, normal, alert1, alert2, overtime, paused' },
  phase: { name: 'Timer phase: idle, running, paused, ended' },
  cue: { name: 'Cue of the running row' },
  name: { name: 'Name of the running row' },
  next_cue: { name: 'Cue of the next (cued) row' },
  next_name: { name: 'Name of the next (cued) row' },
  list_name: { name: 'Name of the followed list' },
  message: { name: 'Message text (the one the operator shows by hand)' },
  auto_message: { name: "Running countdown's automatic message, once it has reached its percent (else empty)" },
  screen_message: { name: "Message the outputs show now: the operator's if visible, else the automatic one (else empty)" },
  speed: { name: 'Counter speed of the running timer, percent' },
}

const DEFAULT_STYLE = { hideLeadingZeros: true, alwaysShowHours: false, clock24h: true }
const pad = (n) => String(n).padStart(2, '0')

/** h:mm:ss, rounded the way the outputs round: up for time left, down for time used. Negative gets "-". */
export function formatHms(ms, roundUp = false) {
  if (ms == null || !Number.isFinite(ms)) return ''
  const neg = ms < 0
  const abs = Math.abs(ms)
  const t = !neg && roundUp ? Math.ceil(abs / 1000) : Math.floor(abs / 1000)
  const out = `${Math.floor(t / 3600)}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`
  return neg && t > 0 ? `-${out}` : out
}

/**
 * Everything the variables and feedbacks need, at instant `now` (server clock).
 * Clock mode and clock rows show the time of day, as FreeCue's display does (Display.tsx).
 * @param {object | null} list PublicList
 * @param {number} now server epoch ms
 * @param {object | null} [settings] PublicSettings (for the venue's UTC offset)
 */
export function snapshot(list, now, settings = null) {
  if (!list) {
    return { list: null, row: null, running: false, view: null, display: '', state: 'idle', phase: 'idle', clock: false, autoMessage: null, screenMessage: null }
  }
  const active = activeView(list, now)
  const { row, view } = active
  const running = !!list.run && !!row && row.id === list.run.rowId
  const style = { ...DEFAULT_STYLE, ...(list.style ?? {}) }
  const clock = !!list.clockMode || row?.type === 'clock'
  const offsetMin = Number.isFinite(settings?.serverUtcOffsetMin) ? settings.serverUtcOffsetMin : -new Date(now).getTimezoneOffset()
  return {
    list,
    row,
    running,
    view,
    display: clock ? formatClock(now, { h24: style.clock24h !== false, seconds: false, offsetMin }) : timerText(row, view, style),
    state: running ? view.state : 'idle',
    phase: running ? view.phase : 'idle',
    clock,
    ...messages(list, active),
  }
}

/** The automatic message and what the outputs show, the way FreeCue's Display.tsx decides it. */
function messages(list, active) {
  const autoMessage = autoMessageOf(active)
  const m = list.message
  const manual = !!m && m.visible && typeof m.text === 'string' && m.text.trim() !== ''
  const shown = !list.hidden && list.style?.show?.message !== false
  return { autoMessage, screenMessage: shown ? (manual ? m.text : autoMessage) : null }
}

/** Variable values for a list at `now` (server clock). Strings, except `speed` (a number). */
export function computeVariables(list, now, settings = null) {
  const s = snapshot(list, now, settings)
  if (!list) {
    return {
      display: '',
      remaining: '',
      elapsed: '',
      state: 'idle',
      phase: 'idle',
      cue: '',
      name: '',
      next_cue: '',
      next_name: '',
      list_name: '',
      message: '',
      auto_message: '',
      screen_message: '',
      speed: 100,
    }
  }
  const next = list.rows.find((r) => r.id === list.nextRowId) ?? null
  return {
    display: s.display,
    remaining: s.running && s.view.remainingMs != null ? formatHms(s.view.remainingMs, true) : '',
    elapsed: s.running ? formatHms(Math.max(0, s.view.elapsedMs)) : '',
    state: s.state,
    phase: s.phase,
    cue: s.running ? s.row.cue : '',
    name: s.running ? s.row.name : '',
    next_cue: next?.cue ?? '',
    next_name: next?.name ?? '',
    list_name: list.name ?? '',
    message: list.message?.text ?? '',
    auto_message: s.autoMessage ?? '',
    screen_message: s.screenMessage ?? '',
    speed: list.run?.speed ?? 100,
  }
}

/** The entries of `next` that differ from `prev`, for setVariableValues. */
export function changedValues(prev, next) {
  const out = {}
  for (const [k, v] of Object.entries(next)) if (!prev || prev[k] !== v) out[k] = v
  return out
}

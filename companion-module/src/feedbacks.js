// Boolean feedbacks. `evaluate(options, ctx)` is pure: ctx = { snap, list, settings } where `snap` comes
// from variables.snapshot() and `settings` is FreeCue's PublicSettings.
import { combineRgb } from '@companion-module/base'
import { OUTPUT_CHOICES } from './actions.js'

export const COLORS = {
  white: combineRgb(255, 255, 255),
  black: combineRgb(0, 0, 0),
  green: combineRgb(0, 153, 51),
  grey: combineRgb(90, 90, 90),
  /** FreeCue's alert1 colour, #FF8C00 */
  alert1: combineRgb(0xff, 0x8c, 0x00),
  /** FreeCue's alert2 / overtime colour, #E8240C */
  alert2: combineRgb(0xe8, 0x24, 0x0c),
  blue: combineRgb(0, 90, 200),
}

export const STATE_CHOICES = ['idle', 'normal', 'alert1', 'alert2', 'overtime', 'paused'].map((id) => ({ id, label: id }))

/** Whether an output is open, from PublicSettings.outputs (`ndi` is a list of senders). */
export function outputOn(settings, kind) {
  const v = settings?.outputs?.[kind]
  return Array.isArray(v) ? v.length > 0 : v != null && v !== ''
}

export const FEEDBACKS = {
  running: {
    name: 'Timer running',
    defaultStyle: { bgcolor: COLORS.green, color: COLORS.white },
    options: [],
    evaluate: (_o, { snap }) => snap.phase === 'running',
  },
  paused: {
    name: 'Timer paused',
    defaultStyle: { bgcolor: COLORS.grey, color: COLORS.white },
    options: [],
    evaluate: (_o, { snap }) => snap.phase === 'paused',
  },
  alert1: {
    name: 'Timer in alert 1',
    defaultStyle: { bgcolor: COLORS.alert1, color: COLORS.white },
    options: [],
    evaluate: (_o, { snap }) => snap.state === 'alert1',
  },
  alert2: {
    name: 'Timer in alert 2',
    defaultStyle: { bgcolor: COLORS.alert2, color: COLORS.white },
    options: [],
    evaluate: (_o, { snap }) => snap.state === 'alert2',
  },
  overtime: {
    name: 'Timer in overtime',
    defaultStyle: { bgcolor: COLORS.alert2, color: COLORS.white },
    options: [],
    evaluate: (_o, { snap }) => snap.state === 'overtime',
  },
  hidden: {
    name: 'Timer hidden',
    defaultStyle: { bgcolor: COLORS.blue, color: COLORS.white },
    options: [],
    evaluate: (_o, { list }) => !!list?.hidden,
  },
  message_visible: {
    name: 'Message visible',
    defaultStyle: { bgcolor: COLORS.blue, color: COLORS.white },
    options: [],
    evaluate: (_o, { list }) => !!list?.message?.visible,
  },
  auto_message_visible: {
    name: 'Automatic message showing (a countdown reached its message percent)',
    defaultStyle: { bgcolor: COLORS.blue, color: COLORS.white },
    options: [],
    evaluate: (_o, { snap }) => snap.autoMessage != null,
  },
  output_on: {
    name: 'Output open',
    defaultStyle: { bgcolor: COLORS.green, color: COLORS.white },
    options: [{ id: 'kind', type: 'dropdown', label: 'Output', default: 'fullscreen', choices: OUTPUT_CHOICES }],
    evaluate: (o, { settings }) => outputOn(settings, o.kind),
  },
  state_is: {
    name: 'Timer state is',
    defaultStyle: { bgcolor: COLORS.alert2, color: COLORS.white },
    options: [{ id: 'state', type: 'dropdown', label: 'State', default: 'overtime', choices: STATE_CHOICES }],
    evaluate: (o, { snap }) => snap.state === o.state,
  },
}

/** Feedbacks whose result depends on the clock (rechecked on the ticker). */
export const TIME_DEPENDENT = ['running', 'paused', 'alert1', 'alert2', 'overtime', 'state_is', 'auto_message_visible']

/** The feedback values that only depend on time, for change detection on the ticker. */
export function timeKey(snap) {
  return `${snap.phase}|${snap.state}|${snap.autoMessage != null}`
}

/** @param {() => { snap: object, list: object | null, settings: object | null }} getCtx */
export function feedbackDefinitions(getCtx) {
  const defs = {}
  for (const [id, def] of Object.entries(FEEDBACKS)) {
    defs[id] = {
      type: 'boolean',
      name: def.name,
      defaultStyle: def.defaultStyle,
      options: def.options,
      callback: (fb) => def.evaluate(fb.options, getCtx()),
    }
  }
  return defs
}

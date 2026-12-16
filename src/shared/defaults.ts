import { nanoid } from 'nanoid'
import { CUE_EVENTS, type AppSettings, type CueEventType, type DisplayStyle, type ListState, type Row, type RowType, type ShowState } from './types'

export const newId = (): string => nanoid(10)

export function defaultStyle(): DisplayStyle {
  return {
    colors: {
      idle: { bg: '#000000', fg: '#8a8a8a' },
      normal: { bg: '#000000', fg: '#ffffff' },
      alert1: { bg: '#FF8C00', fg: '#ffffff' },
      alert2: { bg: '#E8240C', fg: '#ffffff' },
      overtime: { bg: '#E8240C', fg: '#ffffff' },
      paused: { bg: '#000000', fg: '#8a8a8a' },
    },
    font: 'Inter',
    bold: true,
    show: { clock: true, name: true, progress: true, message: true, logo: false },
    size: { digits: 100, name: 100, clock: 100, message: 100 },
    progressDirection: 'ltr',
    clock24h: true,
    clockSeconds: false,
    alwaysShowHours: false,
    hideLeadingZeros: true,
    sounds: { start: null, alert1: null, alert2: null, end: null, volume: 80 },
    logo: null,
    background: null,
    backgroundOpacity: 70,
    ndiAlpha: false,
  }
}

export function defaultOscEvents(): Record<CueEventType, { enabled: boolean; address: string }> {
  return Object.fromEntries(CUE_EVENTS.map((e) => [e, { enabled: true, address: `/freecue/event/${e}` }])) as Record<
    CueEventType,
    { enabled: boolean; address: string }
  >
}

export function defaultSettings(): AppSettings {
  return {
    port: 4410,
    controlPin: null,
    fullscreenDisplayId: null,
    activeListId: null,
    osc: { enabled: false, inPort: 4779, bind: '0.0.0.0', allowFrom: [], targets: [], events: defaultOscEvents() },
    tcp: { enabled: false, port: 31601, bind: '0.0.0.0', allowFrom: [], pushState: true },
    api: { enabled: false, key: null },
  }
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** "HH:MM:00" ten minutes from `now`, rounded up to the minute, in a zone `offsetMin` from UTC. */
export function defaultEndTime(now: number, offsetMin: number): string {
  const local = new Date(now + offsetMin * 60_000 + 10 * 60_000)
  const m = local.getUTCSeconds() > 0 || local.getUTCMilliseconds() > 0 ? local.getUTCMinutes() + 1 : local.getUTCMinutes()
  const h = (local.getUTCHours() + Math.floor(m / 60)) % 24
  return `${pad(h)}:${pad(m % 60)}:00`
}

export function newRow(type: RowType, opts: { now?: number; offsetMin?: number } = {}): Row {
  const now = opts.now ?? Date.now()
  const offsetMin = opts.offsetMin ?? -new Date(now).getTimezoneOffset()
  const timed = type === 'countdown' || type === 'countup' || type === 'endtime'
  return {
    id: newId(),
    cue: '',
    name: '',
    type,
    durationMs: type === 'countdown' || type === 'countup' ? 600_000 : 0,
    endTime: type === 'endtime' ? defaultEndTime(now, offsetMin) : null,
    alert1Ms: timed ? 90_000 : null,
    alert2Ms: null,
    endAction: 'hold',
    notes: '',
    speed: 100,
    forceStart: false,
    startTime: null,
    autoMessage: '',
    autoMessagePct: null,
  }
}

export function newList(name: string): ListState {
  return {
    id: newId(),
    name,
    rows: [],
    autoSchedule: false,
    scheduleStart: null,
    nextRowId: null,
    run: null,
    message: { text: '', visible: false, mode: 'bar' },
    hidden: false,
    clockMode: false,
    style: defaultStyle(),
    rev: 0,
    undo: [],
    redo: [],
    forceFired: {},
    messagePresets: [],
    messageHistory: [],
    log: [],
    lastImportId: null,
  }
}

export function newShow(): ShowState {
  return { lists: [newList('List 1')], settings: defaultSettings() }
}

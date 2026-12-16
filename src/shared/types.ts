export type RowType = 'countdown' | 'countup' | 'endtime' | 'stopwatch' | 'clock' | 'text' | 'spacer'
export type EndAction = 'overtime' | 'hold' | 'repeat' | 'startNext' | 'stop'
export type TimerState = 'idle' | 'normal' | 'alert1' | 'alert2' | 'overtime' | 'paused'
export type Role = 'control' | 'display' | 'presenter'

export const ROW_TYPES: RowType[] = ['countdown', 'countup', 'endtime', 'stopwatch', 'clock', 'text', 'spacer']
export const END_ACTIONS: EndAction[] = ['hold', 'overtime', 'repeat', 'startNext', 'stop']

export interface Row {
  id: string
  cue: string
  name: string
  type: RowType
  durationMs: number
  /** "HH:MM:SS" (venue local time) for endtime rows */
  endTime: string | null
  alert1Ms: number | null
  alert2Ms: number | null
  endAction: EndAction
  notes: string
  /** counter speed in percent, 10–150 */
  speed: number
  /** start automatically at startTime */
  forceStart: boolean
  /** "HH:MM:SS" venue time, used by force start (and as a schedule anchor) */
  startTime: string | null
  /** countdowns: message shown on the outputs once the row reaches autoMessagePct of its time */
  autoMessage: string
  /** percent of the countdown elapsed (1–99), or null = off */
  autoMessagePct: number | null
}

export type RowFields = Omit<Row, 'id'>

export interface Run {
  rowId: string
  /** server epoch ms */
  startedAt: number
  pausedAt: number | null
  accumulatedPauseMs: number
  /** subtracted from remaining; +1 min of time means adjustMs -= 60000 */
  adjustMs: number
  /** endtime rows: absolute target instant */
  scheduledEndAt?: number
  /** set by the hold end action; a held run is not "paused" */
  ended?: boolean
  /** set once when an overtime row crosses zero */
  overtimeNotified?: boolean
  /** counter speed in percent (default 100) */
  speed?: number
  /** counter time consumed before the current speed segment (default 0) */
  baseMs?: number
  /** identifies one run of a row (kept through speed changes) */
  runId?: string
}

export type SoundId = 'chime' | 'beep' | 'double' | 'bell' | 'buzzer' | 'tick'
export const SOUND_IDS: SoundId[] = ['chime', 'beep', 'double', 'bell', 'buzzer', 'tick']

export interface SoundSettings {
  start: SoundId | null
  alert1: SoundId | null
  alert2: SoundId | null
  end: SoundId | null
  /** 0–100 */
  volume: number
}

export type LogType = 'start' | 'stop' | 'pause' | 'resume' | 'end' | 'adjust' | 'speed' | 'forceStart'

export interface LogEntry {
  t: number
  type: LogType
  rowId: string
  cue: string
  name: string
  detail?: string
  /** start entries: planned start instant (force start or schedule), if any */
  plannedStartMs?: number | null
  /** start entries: planned real-time duration */
  plannedDurationMs?: number | null
}

/** Events the engine emits for integrations and sound cues. */
export type CueEventType = 'start' | 'pause' | 'resume' | 'stop' | 'alert1' | 'alert2' | 'zero' | 'overtime'
export const CUE_EVENTS: CueEventType[] = ['start', 'pause', 'resume', 'stop', 'alert1', 'alert2', 'zero', 'overtime']

export interface CueEvent {
  listId: string
  type: CueEventType
  t: number
  rowId: string
  cue: string
  name: string
  remainingMs: number | null
}

export interface StateColors {
  bg: string
  fg: string
}

export interface DisplayStyle {
  colors: Record<TimerState, StateColors>
  font: string
  bold: boolean
  show: { clock: boolean; name: boolean; progress: boolean; message: boolean; logo: boolean }
  /** percent, 50–150 (message: 50–300) */
  size: { digits: number; name: number; clock: number; message: number }
  /** direction in which the used part of the bar grows */
  progressDirection: 'ltr' | 'rtl'
  clock24h: boolean
  clockSeconds: boolean
  alwaysShowHours: boolean
  hideLeadingZeros: boolean
  sounds: SoundSettings
  logo: string | null
  background: string | null
  /** 0–100 */
  backgroundOpacity: number
  ndiAlpha: boolean
}

export interface Message {
  text: string
  visible: boolean
  mode: 'bar' | 'full'
}

export interface ListState {
  id: string
  name: string
  rows: Row[]
  autoSchedule: boolean
  /** "HH:MM:SS" or null = now */
  scheduleStart: string | null
  nextRowId: string | null
  run: Run | null
  message: Message
  hidden: boolean
  clockMode: boolean
  style: DisplayStyle
  rev: number
  undo: Row[][]
  redo: Row[][]
  /** rowId → local "YYYY-MM-DD HH:MM:SS" of the occurrence already force-started */
  forceFired: Record<string, string>
  messagePresets: string[]
  messageHistory: string[]
  log: LogEntry[]
  /** import id of the most recent appendRows, so chunks share one undo step */
  lastImportId?: string | null
}

/** What clients receive: no undo/redo stacks or log, but flags whether undo is available. */
export type PublicList = Omit<ListState, 'undo' | 'redo' | 'log' | 'forceFired' | 'lastImportId'> & {
  canUndo: boolean
  canRedo: boolean
  logSize: number
}

export interface OscTarget {
  host: string
  port: number
  enabled: boolean
}

export interface OscSettings {
  enabled: boolean
  inPort: number
  bind: string
  allowFrom: string[]
  targets: OscTarget[]
  events: Record<CueEventType, { enabled: boolean; address: string }>
}

export interface TcpSettings {
  enabled: boolean
  port: number
  bind: string
  allowFrom: string[]
  pushState: boolean
}

export interface ApiSettings {
  enabled: boolean
  key: string | null
}

export interface AppSettings {
  port: number
  controlPin: string | null
  fullscreenDisplayId: number | null
  activeListId: string | null
  osc: OscSettings
  tcp: TcpSettings
  api: ApiSettings
}

export interface OutputsState {
  fullscreen: string | null
  presenter: string | null
  preview: string | null
  ndi: string[]
}

export interface ShowState {
  lists: ListState[]
  settings: AppSettings
}

export interface ListSummary {
  id: string
  name: string
}

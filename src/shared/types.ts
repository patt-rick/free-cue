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
  /** percent, 50–150 */
  size: { digits: number; name: number; clock: number }
  /** direction in which the used part of the bar grows */
  progressDirection: 'ltr' | 'rtl'
  clock24h: boolean
  clockSeconds: boolean
  alwaysShowHours: boolean
  hideLeadingZeros: boolean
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
}

/** What clients receive: no undo/redo stacks, but flags whether they are available. */
export type PublicList = Omit<ListState, 'undo' | 'redo'> & { canUndo: boolean; canRedo: boolean }

export interface AppSettings {
  port: number
  controlPin: string | null
  fullscreenDisplayId: number | null
}

export interface ShowState {
  lists: ListState[]
  settings: AppSettings
}

export interface ListSummary {
  id: string
  name: string
}

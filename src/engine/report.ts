import type { LogEntry } from '../shared/types'

export interface ReportRow {
  rowId: string
  cue: string
  name: string
  plannedStart: number | null
  plannedDuration: number | null
  actualStart: number
  actualEnd: number | null
  /** running time, paused time excluded */
  actualDuration: number
  /** actual - planned duration (positive = over), null when nothing was planned */
  overUnder: number | null
  /** actual start - planned start (positive = late) */
  startDelta: number | null
  running: boolean
}

export interface Report {
  rows: ReportRow[]
  totalPlanned: number
  totalActual: number
  totalOverUnder: number
}

/** Planned vs actual, built only from the show log so later edits or deletions don't change history. */
export function buildReport(log: LogEntry[], now: number): Report {
  const rows: ReportRow[] = []
  let open: (ReportRow & { pausedAt: number | null; pausedMs: number }) | null = null

  const close = (t: number) => {
    if (!open) return
    const pauseTail = open.pausedAt != null ? t - open.pausedAt : 0
    open.actualEnd = t
    open.actualDuration = Math.max(0, t - open.actualStart - open.pausedMs - pauseTail)
    open.overUnder = open.plannedDuration != null ? open.actualDuration - open.plannedDuration : null
    open.running = false
    const { pausedAt: _p, pausedMs: _m, ...row } = open
    rows.push(row)
    open = null
  }

  for (const e of log) {
    switch (e.type) {
      case 'start':
      case 'forceStart':
        close(e.t)
        open = {
          rowId: e.rowId,
          cue: e.cue,
          name: e.name,
          plannedStart: e.plannedStartMs ?? null,
          plannedDuration: e.plannedDurationMs ?? null,
          actualStart: e.t,
          actualEnd: null,
          actualDuration: 0,
          overUnder: null,
          startDelta: e.plannedStartMs != null ? e.t - e.plannedStartMs : null,
          running: true,
          pausedAt: null,
          pausedMs: 0,
        }
        break
      case 'pause':
        if (open && open.rowId === e.rowId && open.pausedAt == null) open.pausedAt = e.t
        break
      case 'resume':
        if (open && open.rowId === e.rowId && open.pausedAt != null) {
          open.pausedMs += e.t - open.pausedAt
          open.pausedAt = null
        }
        break
      case 'stop':
      case 'end':
        // overtime/repeat reach zero but keep running; the row closes on its real stop
        if (e.type === 'end' && e.detail === 'continues') break
        if (open && open.rowId === e.rowId) close(e.t)
        break
      default:
        break
    }
  }

  if (open) {
    const o = open as ReportRow & { pausedAt: number | null; pausedMs: number }
    const pauseTail = o.pausedAt != null ? now - o.pausedAt : 0
    o.actualDuration = Math.max(0, now - o.actualStart - o.pausedMs - pauseTail)
    o.overUnder = o.plannedDuration != null ? o.actualDuration - o.plannedDuration : null
    const { pausedAt: _p, pausedMs: _m, ...row } = o
    rows.push(row)
  }

  const totalPlanned = rows.reduce((s, r) => s + (r.plannedDuration ?? 0), 0)
  const totalActual = rows.reduce((s, r) => s + r.actualDuration, 0)
  const totalOverUnder = rows.reduce((s, r) => s + (r.overUnder ?? 0), 0)
  return { rows, totalPlanned, totalActual, totalOverUnder }
}

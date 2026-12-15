import { computeTimer, isRunnable, nextRunnable, resolveEndTime, speedOf } from '../shared/timing'
import type { ListState, LogEntry, Row } from '../shared/types'
import { type Ctx, logEntry, startRow } from './reducer'

export interface TickResult {
  list: ListState
  log: LogEntry[]
}

const FORCE_WINDOW_MS = 60_000

const pad = (n: number) => String(n).padStart(2, '0')

/** Venue-local "YYYY-MM-DD HH:MM:SS" of an instant: the identity of a force-start occurrence. */
export function localKey(t: number, offsetMin: number): string {
  const d = new Date(t + offsetMin * 60_000)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
}

/**
 * Rows whose force-start time has come (within the last minute) and that have not fired for this occurrence.
 * Returns the row to start (the latest due) and the keys to mark for every due row.
 */
export function forceStartDue(list: ListState, ctx: Ctx): { row: Row | null; at: number; marks: Record<string, string> } | null {
  let best: { row: Row; at: number } | null = null
  const marks: Record<string, string> = {}
  for (const row of list.rows) {
    if (!row.forceStart || !row.startTime || !isRunnable(row)) continue
    const at = resolveEndTime(row.startTime, ctx.now, ctx.offsetMin)
    if (at > ctx.now || ctx.now - at >= FORCE_WINDOW_MS) continue
    const key = localKey(at, ctx.offsetMin)
    if (list.forceFired[row.id] === key) continue
    marks[row.id] = key
    if (list.run?.rowId === row.id && !list.run.ended) continue // already live: just remember it fired
    if (!best || at > best.at) best = { row, at }
  }
  if (!Object.keys(marks).length) return null
  return best ? { ...best, marks } : { row: null, at: 0, marks }
}

/**
 * Advance a list in time: force starts first, then the running row's end action once it reaches zero.
 * Returns the same list object when nothing changed, so callers can skip broadcasting.
 */
export function tickList(list: ListState, ctx: Ctx): TickResult {
  const due = forceStartDue(list, ctx)
  if (due) {
    const marked = { ...list, forceFired: { ...list.forceFired, ...due.marks } }
    if (due.row) {
      // start exactly at the scheduled instant so a late tick does not drift
      const res = startRow(marked, due.row, due.at, ctx, 'forceStart')
      return { list: { ...res.list, rev: list.rev + 1 }, log: res.log }
    }
    return { list: { ...marked, rev: list.rev + 1 }, log: [] }
  }

  const run = list.run
  if (!run || run.pausedAt != null || run.ended) return { list, log: [] }
  const row = list.rows.find((r) => r.id === run.rowId)
  if (!row || !isRunnable(row)) return { list, log: [] }
  const v = computeTimer(row, run, ctx.now)
  if (v.remainingMs == null || v.remainingMs > 0) return { list, log: [] }

  // exact real instant remaining hit zero (counter overrun converted back to real time)
  const sp = row.type === 'endtime' ? 1 : speedOf(run)
  const endAt = Math.round(ctx.now + v.remainingMs / sp)
  const bump = (l: ListState, log: LogEntry[] = []): TickResult => ({ list: { ...l, rev: list.rev + 1 }, log })
  // overtime and repeat keep the row running: mark the end so the report waits for the real stop
  const continues = row.endAction === 'overtime' || (row.endAction === 'repeat' && (row.type === 'countdown' || row.type === 'countup') && row.durationMs >= 1000)
  const ended = logEntry('end', row, endAt, continues ? { detail: 'continues' } : {})

  switch (row.endAction) {
    case 'overtime':
      if (run.overtimeNotified) return { list, log: [] }
      return bump({ ...list, run: { ...run, overtimeNotified: true } }, [ended])
    case 'repeat':
      if ((row.type === 'countdown' || row.type === 'countup') && row.durationMs >= 1000) {
        const period = row.durationMs / speedOf(run) // real time per repetition
        const overrun = ctx.now - endAt
        const segStart = endAt + Math.floor(overrun / period) * period
        return bump(
          { ...list, run: { ...run, startedAt: Math.round(segStart), baseMs: 0, adjustMs: 0, accumulatedPauseMs: 0 } },
          [ended],
        )
      }
      return bump({ ...list, run: { ...run, pausedAt: endAt, ended: true } }, [ended])
    case 'startNext': {
      // honour a manual Set Next; otherwise the row after this one
      const cued = list.rows.find((r) => r.id === list.nextRowId && r.id !== row.id && isRunnable(r))
      const next = cued ?? nextRunnable(list.rows, row.id)
      if (!next) return bump({ ...list, run: { ...run, pausedAt: endAt, ended: true } }, [ended])
      const res = startRow({ ...list, run: { ...run, ended: true } }, next, endAt, ctx)
      return bump(res.list, [ended, ...res.log])
    }
    case 'stop':
      return bump({ ...list, run: null, nextRowId: list.nextRowId ?? nextRunnable(list.rows, row.id)?.id ?? null }, [ended])
    case 'hold':
    default:
      return bump({ ...list, run: { ...run, pausedAt: endAt, ended: true } }, [ended])
  }
}

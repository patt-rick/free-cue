import { computeTimer, isRunnable, nextRunnable } from '../shared/timing'
import type { ListState } from '../shared/types'
import { type Ctx, startRow } from './reducer'

/**
 * Apply the running row's end action once it reaches zero.
 * Returns the same object when nothing changed, so callers can skip broadcasting.
 */
export function tickList(list: ListState, ctx: Ctx): ListState {
  const run = list.run
  if (!run || run.pausedAt != null || run.ended) return list
  const row = list.rows.find((r) => r.id === run.rowId)
  if (!row || !isRunnable(row)) return list
  const v = computeTimer(row, run, ctx.now)
  if (v.remainingMs == null || v.remainingMs > 0) return list

  const endAt = ctx.now + v.remainingMs // exact instant remaining hit zero (remaining ≤ 0)
  const bump = (l: ListState): ListState => ({ ...l, rev: list.rev + 1 })

  switch (row.endAction) {
    case 'overtime':
      if (run.overtimeNotified) return list
      return bump({ ...list, run: { ...run, overtimeNotified: true } })
    case 'repeat':
      if ((row.type === 'countdown' || row.type === 'countup') && row.durationMs >= 1000) {
        const overrun = -v.remainingMs
        const periods = Math.floor(overrun / row.durationMs) + 1
        // shift the anchor so exactly `periods` whole durations have been consumed
        return bump({ ...list, run: { ...run, startedAt: run.startedAt + periods * row.durationMs } })
      }
      return bump({ ...list, run: { ...run, pausedAt: endAt, ended: true } })
    case 'startNext': {
      // honour a manual Set Next; otherwise the row after this one
      const cued = list.rows.find((r) => r.id === list.nextRowId && r.id !== row.id && isRunnable(r))
      const next = cued ?? nextRunnable(list.rows, row.id)
      if (!next) return bump({ ...list, run: { ...run, pausedAt: endAt, ended: true } })
      return bump(startRow(list, next, endAt, ctx))
    }
    case 'stop':
      return bump({ ...list, run: null, nextRowId: list.nextRowId ?? nextRunnable(list.rows, row.id)?.id ?? null })
    case 'hold':
    default:
      return bump({ ...list, run: { ...run, pausedAt: endAt, ended: true } })
  }
}

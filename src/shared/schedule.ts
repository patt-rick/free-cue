import { resolveEndTime } from './timing'
import type { Row } from './types'

export type Planned = { start: number; end: number } | null

/** Today's instant for venue-local "HH:MM:SS". */
export function todayAt(hhmmss: string, now: number, offsetMin: number): number {
  return resolveEndTime(hhmmss, now, offsetMin)
}

/**
 * Chain planned start/end times down the list.
 * - countdown/countup: start = cursor, end = start + duration
 * - endtime: anchor, end fixed at its time of day
 * - text: passes through (start = end = cursor)
 * - stopwatch/clock/spacer: break the chain; the following rows get null until an endtime re-anchors it
 */
export function planSchedule(
  rows: Row[],
  scheduleStart: string | null,
  now: number,
  offsetMin: number,
): Record<string, Planned> {
  const out: Record<string, Planned> = {}
  let cursor: number | null = scheduleStart ? todayAt(scheduleStart, now, offsetMin) : now
  for (const r of rows) {
    // a force-start row is an anchor: it starts at its own time whatever came before
    if (r.forceStart && r.startTime && r.type !== 'text' && r.type !== 'spacer') {
      cursor = resolveEndTime(r.startTime, cursor ?? now, offsetMin)
    }
    switch (r.type) {
      case 'countdown':
      case 'countup': {
        if (cursor == null) {
          out[r.id] = null
          break
        }
        const real = Math.round((r.durationMs * 100) / (r.speed || 100))
        out[r.id] = { start: cursor, end: cursor + real }
        cursor += real
        break
      }
      case 'endtime': {
        const ref: number = cursor ?? now
        const end: number = r.endTime ? resolveEndTime(r.endTime, ref, offsetMin) : ref
        out[r.id] = cursor == null ? { start: end, end } : { start: cursor, end }
        cursor = end
        break
      }
      case 'text':
        out[r.id] = cursor == null ? null : { start: cursor, end: cursor }
        break
      default:
        out[r.id] = null
        cursor = null
    }
  }
  return out
}

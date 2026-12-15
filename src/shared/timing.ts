import type { Row, Run, TimerState } from './types'

export interface TimerView {
  phase: 'idle' | 'running' | 'paused' | 'ended'
  state: TimerState
  /** Value to show. Countdown-like: remaining (negative = overtime). Count-up/stopwatch: elapsed. Clock: now. */
  displayMs: number
  /** Time left before the row's end, or null when the type has no end. */
  remainingMs: number | null
  elapsedMs: number
  /** 0..1, the used part of the bar */
  progress: number
  /** server epoch ms at which the timer reaches zero, null while paused / no end */
  endsAt: number | null
}

const DAY = 86_400_000

export function isRunnable(row: Row): boolean {
  return row.type !== 'text' && row.type !== 'spacer'
}

export function hasEnd(row: Row): boolean {
  return row.type === 'countdown' || row.type === 'countup' || row.type === 'endtime'
}

/** Countdown-style display (remaining shown, rounded up). */
export function isCountdownLike(row: Row): boolean {
  return row.type === 'countdown' || row.type === 'endtime'
}

export function isPaused(run: Run | null): boolean {
  return !!run && run.pausedAt != null && !run.ended
}

export function nextRunnable(rows: Row[], afterId: string | null): Row | null {
  let i = afterId == null ? 0 : rows.findIndex((r) => r.id === afterId) + 1
  if (afterId != null && i === 0) return null
  for (; i < rows.length; i++) if (isRunnable(rows[i])) return rows[i]
  return null
}

export function parseHms(hms: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(hms.trim())
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2]), s = Number(m[3] ?? 0)
  if (h > 23 || mi > 59 || s > 59) return null
  return ((h * 60 + mi) * 60 + s) * 1000
}

/**
 * The instant at which local time `hhmmss` (in a zone `offsetMin` minutes from UTC) occurs nearest to `ref`,
 * within (ref - 12h, ref + 12h]. A just-passed time therefore yields an instant in the past (overtime).
 */
export function resolveEndTime(hhmmss: string, ref: number, offsetMin: number): number {
  const tod = parseHms(hhmmss)
  if (tod == null) return ref
  const off = offsetMin * 60_000
  const localRef = ref + off
  const dayStart = Math.floor(localRef / DAY) * DAY
  let t = dayStart + tod
  while (t - localRef > DAY / 2) t -= DAY
  while (t - localRef <= -DAY / 2) t += DAY
  return t - off
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n
}

export function elapsedOf(run: Run, now: number): number {
  return (run.pausedAt ?? now) - run.startedAt - run.accumulatedPauseMs + run.adjustMs
}

export function computeTimer(row: Row | null, run: Run | null, now: number): TimerView {
  if (!row) {
    return { phase: 'idle', state: 'idle', displayMs: 0, remainingMs: null, elapsedMs: 0, progress: 0, endsAt: null }
  }
  const active = !!run && run.rowId === row.id
  if (!active || !run) {
    const idleDisplay = row.type === 'countdown' ? row.durationMs : row.type === 'clock' ? now : 0
    return {
      phase: 'idle',
      state: 'idle',
      displayMs: idleDisplay,
      remainingMs: row.type === 'countdown' || row.type === 'countup' ? row.durationMs : null,
      elapsedMs: 0,
      progress: 0,
      endsAt: null,
    }
  }

  const paused = isPaused(run)
  const t = run.pausedAt ?? now
  const elapsed = elapsedOf(run, now)
  let remaining: number | null = null
  let display = 0
  let progress = 0
  let endsAt: number | null = null

  switch (row.type) {
    case 'countdown':
      remaining = row.durationMs - elapsed
      display = remaining
      progress = row.durationMs > 0 ? clamp01(elapsed / row.durationMs) : 1
      endsAt = run.startedAt + run.accumulatedPauseMs - run.adjustMs + row.durationMs
      break
    case 'countup':
      remaining = row.durationMs - elapsed
      display = Math.max(0, elapsed)
      progress = row.durationMs > 0 ? clamp01(elapsed / row.durationMs) : 1
      endsAt = run.startedAt + run.accumulatedPauseMs - run.adjustMs + row.durationMs
      break
    case 'endtime': {
      const target = run.scheduledEndAt ?? run.startedAt
      remaining = target - t - run.adjustMs
      display = remaining
      const span = target - run.adjustMs - run.startedAt
      progress = span > 0 ? clamp01((t - run.startedAt) / span) : 1
      endsAt = target - run.adjustMs
      break
    }
    case 'stopwatch':
      display = Math.max(0, elapsed)
      break
    case 'clock':
      display = now
      break
    default:
      break
  }

  let state: TimerState
  if (run.ended) {
    state = row.alert2Ms != null ? 'alert2' : 'overtime'
    if (remaining != null) {
      remaining = Math.max(0, remaining)
      if (isCountdownLike(row)) display = remaining
    }
  } else if (paused) {
    state = 'paused'
  } else if (remaining != null && remaining < 0) {
    state = 'overtime'
  } else if (remaining != null && row.alert2Ms != null && remaining <= row.alert2Ms) {
    state = 'alert2'
  } else if (remaining != null && row.alert1Ms != null && remaining <= row.alert1Ms) {
    state = 'alert1'
  } else {
    state = 'normal'
  }

  return {
    phase: run.ended ? 'ended' : paused ? 'paused' : 'running',
    state,
    displayMs: display,
    remainingMs: remaining,
    elapsedMs: elapsed,
    progress,
    endsAt: paused ? null : endsAt,
  }
}

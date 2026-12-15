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

/** Speed factor of a run (1 = 100%). */
export function speedOf(run: Run): number {
  return (run.speed ?? 100) / 100
}

/** Counter time elapsed: baseMs + real running time × speed + adjust. */
export function elapsedOf(run: Run, now: number): number {
  return (run.baseMs ?? 0) + ((run.pausedAt ?? now) - run.startedAt - run.accumulatedPauseMs) * speedOf(run) + run.adjustMs
}

/** Types whose counter speed can change. */
export function speedAdjustable(row: Row): boolean {
  return row.type === 'countdown' || row.type === 'countup' || row.type === 'stopwatch'
}

/**
 * Change a run's speed without a jump in the counter: fold the time counted so far into baseMs and
 * start a new segment now (keeping a pause in place).
 */
export function rebaseSpeed(run: Run, now: number, percent: number): Run {
  const counted = elapsedOf(run, now) - run.adjustMs
  return {
    ...run,
    baseMs: counted,
    startedAt: now,
    accumulatedPauseMs: 0,
    pausedAt: run.pausedAt != null ? now : null,
    speed: percent,
  }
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
      endsAt = run.startedAt + run.accumulatedPauseMs + (row.durationMs - (run.baseMs ?? 0) - run.adjustMs) / speedOf(run)
      break
    case 'countup':
      remaining = row.durationMs - elapsed
      display = Math.max(0, elapsed)
      progress = row.durationMs > 0 ? clamp01(elapsed / row.durationMs) : 1
      endsAt = run.startedAt + run.accumulatedPauseMs + (row.durationMs - (run.baseMs ?? 0) - run.adjustMs) / speedOf(run)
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

import { describe, expect, it } from 'vitest'
import { computeTimer, isPaused, isRunnable, nextRunnable, resolveEndTime } from '../../src/shared/timing'
import type { Row, Run } from '../../src/shared/types'

function row(p: Partial<Row> = {}): Row {
  return {
    id: 'a', cue: '', name: '', type: 'countdown', durationMs: 60_000, endTime: null,
    alert1Ms: null, alert2Ms: null, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, autoMessage: '', autoMessagePct: null, ...p,
  }
}
function run(p: Partial<Run> = {}): Run {
  return { rowId: 'a', startedAt: 0, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0, ...p }
}

describe('computeTimer', () => {
  it('countdown running', () => {
    const v = computeTimer(row(), run(), 10_000)
    expect(v.displayMs).toBe(50_000)
    expect(v.state).toBe('normal')
    expect(v.phase).toBe('running')
    expect(v.progress).toBeCloseTo(1 / 6)
    expect(v.endsAt).toBe(60_000)
  })

  it('alert thresholds and overtime', () => {
    const r = row({ alert1Ms: 40_000, alert2Ms: 20_000 })
    expect(computeTimer(r, run(), 25_000).state).toBe('alert1')
    expect(computeTimer(r, run(), 45_000).state).toBe('alert2')
    const ot = computeTimer(r, run(), 61_000)
    expect(ot.state).toBe('overtime')
    expect(ot.displayMs).toBe(-1000)
  })

  it('pause freezes the counter and wins over alerts', () => {
    const v = computeTimer(row({ alert1Ms: 40_000 }), run({ pausedAt: 30_000 }), 50_000)
    expect(v.displayMs).toBe(30_000)
    expect(v.state).toBe('paused')
    expect(v.phase).toBe('paused')
    expect(v.endsAt).toBeNull()
  })

  it('resume accounts for accumulated pause', () => {
    expect(computeTimer(row(), run({ accumulatedPauseMs: 20_000 }), 50_000).displayMs).toBe(30_000)
  })

  it('+1 min (adjustMs -60000) adds remaining time and moves endsAt, for countdown', () => {
    const v = computeTimer(row(), run({ adjustMs: -60_000 }), 10_000)
    expect(v.displayMs).toBe(110_000)
    expect(v.endsAt).toBe(120_000)
  })

  it('+1 min on count up gives more remaining and shows less elapsed', () => {
    const v = computeTimer(row({ type: 'countup' }), run({ adjustMs: -60_000 }), 70_000)
    expect(v.displayMs).toBe(10_000)
    expect(v.remainingMs).toBe(50_000)
    expect(v.endsAt).toBe(120_000)
  })

  it('+1 min on end time adds remaining and moves endsAt', () => {
    const base = run({ scheduledEndAt: 100_000 })
    const v0 = computeTimer(row({ type: 'endtime' }), base, 40_000)
    const v1 = computeTimer(row({ type: 'endtime' }), { ...base, adjustMs: -60_000 }, 40_000)
    expect(v0.displayMs).toBe(60_000)
    expect(v1.displayMs).toBe(120_000)
    expect(v1.endsAt).toBe(160_000)
  })

  it('count up shows elapsed and uses remaining for alerts', () => {
    const v = computeTimer(row({ type: 'countup', alert1Ms: 40_000 }), run(), 50_000)
    expect(v.displayMs).toBe(50_000)
    expect(v.remainingMs).toBe(10_000)
    expect(v.state).toBe('alert1')
  })

  it('stopwatch shows elapsed with no end', () => {
    const v = computeTimer(row({ type: 'stopwatch' }), run(), 5_000)
    expect(v.displayMs).toBe(5_000)
    expect(v.remainingMs).toBeNull()
    expect(v.state).toBe('normal')
  })

  it('ended hold shows 0 in alert2 colour when alert2 is set, otherwise overtime', () => {
    const held = run({ pausedAt: 60_000, ended: true })
    const a = computeTimer(row({ alert2Ms: 20_000 }), held, 90_000)
    expect(a.displayMs).toBe(0)
    expect(a.state).toBe('alert2')
    expect(a.phase).toBe('ended')
    expect(computeTimer(row(), held, 90_000).state).toBe('overtime')
    expect(isPaused(held)).toBe(false)
  })

  it('a row that is not the running row is idle even while another row is paused', () => {
    const v = computeTimer(row({ id: 'b' }), run({ pausedAt: 5_000 }), 10_000)
    expect(v.state).toBe('idle')
    expect(v.displayMs).toBe(60_000)
  })

  it('no run: idle values', () => {
    expect(computeTimer(row(), null, 0).displayMs).toBe(60_000)
    expect(computeTimer(row({ type: 'countup' }), null, 0).displayMs).toBe(0)
    expect(computeTimer(null, null, 0).state).toBe('idle')
  })
})

describe('row helpers', () => {
  const rows = [row({ id: 't', type: 'text' }), row({ id: 'a' }), row({ id: 's', type: 'spacer' }), row({ id: 'b' })]
  it('isRunnable', () => {
    expect(rows.map(isRunnable)).toEqual([false, true, false, true])
  })
  it('nextRunnable skips text and spacer', () => {
    expect(nextRunnable(rows, null)?.id).toBe('a')
    expect(nextRunnable(rows, 'a')?.id).toBe('b')
    expect(nextRunnable(rows, 'b')).toBeNull()
    expect(nextRunnable(rows, 'missing')).toBeNull()
  })
})

describe('resolveEndTime (UTC offset 0)', () => {
  const at = (h: number, m: number, s = 0) => Date.UTC(2026, 0, 10, h, m, s)
  it('later today', () => {
    expect(resolveEndTime('14:30:00', at(14, 0), 0)).toBe(at(14, 30))
  })
  it('across midnight forward', () => {
    expect(resolveEndTime('00:30:00', at(23, 50), 0)).toBe(at(23, 50) + 40 * 60_000)
  })
  it('a just-passed time is in the past, not tomorrow', () => {
    expect(resolveEndTime('14:30:00', at(14, 30, 5), 0)).toBe(at(14, 30))
  })
  it('respects the venue offset', () => {
    // venue is UTC+2: 14:30 local = 12:30 UTC
    expect(resolveEndTime('14:30:00', at(12, 0), 120)).toBe(at(12, 30))
  })
})

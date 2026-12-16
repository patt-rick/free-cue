import { describe, expect, it } from 'vitest'
import { planSchedule } from '../../src/shared/schedule'
import type { Row } from '../../src/shared/types'

const r = (id: string, p: Partial<Row>): Row => ({
  id, cue: '', name: '', type: 'countdown', durationMs: 0, endTime: null,
  alert1Ms: null, alert2Ms: null, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, autoMessage: '', autoMessagePct: null, ...p,
})
const at = (h: number, m: number) => Date.UTC(2026, 0, 10, h, m)
const now = at(8, 0)
const min = 60_000

describe('planSchedule', () => {
  it('chains durations from the schedule start', () => {
    const p = planSchedule(
      [r('a', { durationMs: 10 * min }), r('b', { durationMs: 20 * min }), r('c', { type: 'countup', durationMs: 5 * min })],
      '09:00:00', now, 0,
    )
    expect(p.a).toEqual({ start: at(9, 0), end: at(9, 10) })
    expect(p.b).toEqual({ start: at(9, 10), end: at(9, 30) })
    expect(p.c).toEqual({ start: at(9, 30), end: at(9, 35) })
  })

  it('end time rows anchor the chain', () => {
    const p = planSchedule(
      [r('a', { durationMs: 30 * min }), r('e', { type: 'endtime', endTime: '10:00:00' }), r('b', { durationMs: 10 * min })],
      '09:00:00', now, 0,
    )
    expect(p.e).toEqual({ start: at(9, 30), end: at(10, 0) })
    expect(p.b).toEqual({ start: at(10, 0), end: at(10, 10) })
  })

  it('spacers break the chain until an end time re-anchors it', () => {
    const p = planSchedule(
      [r('a', { durationMs: 10 * min }), r('s', { type: 'spacer' }), r('b', { durationMs: 10 * min }),
        r('e', { type: 'endtime', endTime: '11:00:00' }), r('c', { durationMs: 5 * min })],
      '09:00:00', now, 0,
    )
    expect(p.s).toBeNull()
    expect(p.b).toBeNull()
    expect(p.e).toEqual({ start: at(11, 0), end: at(11, 0) })
    expect(p.c).toEqual({ start: at(11, 0), end: at(11, 5) })
  })

  it('text rows pass through', () => {
    const p = planSchedule([r('t', { type: 'text' }), r('a', { durationMs: 10 * min })], null, now, 0)
    expect(p.t).toEqual({ start: now, end: now })
    expect(p.a).toEqual({ start: now, end: now + 10 * min })
  })
})

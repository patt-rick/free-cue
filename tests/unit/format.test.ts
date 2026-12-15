import { describe, expect, it } from 'vitest'
import { formatClock, formatHms, formatTimer, parseDuration, parseTimeOfDay } from '../../src/shared/format'

describe('formatTimer', () => {
  it('m:ss under an hour with leading zeros hidden', () => {
    expect(formatTimer(65_000)).toBe('1:05')
    expect(formatTimer(5_000)).toBe('0:05')
  })
  it('h:mm:ss from one hour', () => {
    expect(formatTimer(3_723_000)).toBe('1:02:03')
  })
  it('keeps leading zeros when asked', () => {
    expect(formatTimer(65_000, { hideLeadingZeros: false })).toBe('01:05')
    expect(formatTimer(65_000, { alwaysShowHours: true, hideLeadingZeros: false })).toBe('00:01:05')
  })
  it('overtime gets a plus', () => {
    expect(formatTimer(-9_000)).toBe('+0:09')
  })
  it('countdown rounds up', () => {
    expect(formatTimer(59_999, { roundUp: true })).toBe('1:00')
    expect(formatTimer(60_000, { roundUp: true })).toBe('1:00')
    expect(formatTimer(59_999)).toBe('0:59')
  })
  it('just past zero shows 0:00 not +0:00', () => {
    expect(formatTimer(-200, { roundUp: true })).toBe('0:00')
  })
})

describe('formatHms / formatClock', () => {
  it('formatHms', () => {
    expect(formatHms(3_723_000)).toBe('01:02:03')
    expect(formatHms(-5_000)).toBe('+00:00:05')
  })
  it('formatClock 24h and 12h with offset', () => {
    const t = Date.UTC(2026, 0, 1, 21, 49, 7)
    expect(formatClock(t, { offsetMin: 0 })).toBe('21:49')
    expect(formatClock(t, { offsetMin: 0, seconds: true })).toBe('21:49:07')
    expect(formatClock(t, { offsetMin: 0, h24: false })).toBe('9:49 PM')
    expect(formatClock(t, { offsetMin: 60 })).toBe('22:49')
  })
})

describe('parseDuration', () => {
  it.each([
    ['1:30', 90_000],
    ['1:02:03', 3_723_000],
    ['90', 5_400_000],
    ['1h', 3_600_000],
    ['10m', 600_000],
    ['45s', 45_000],
    ['1h30m', 5_400_000],
    ['5:00', 300_000],
  ])('%s', (input, ms) => {
    expect(parseDuration(input)).toBe(ms)
  })
  it.each(['', 'abc', '1:75', '1:2:3:4', '-5'])('rejects %s', (input) => {
    expect(parseDuration(input)).toBeNull()
  })
})

describe('parseTimeOfDay', () => {
  it('parses', () => {
    expect(parseTimeOfDay('14:30')).toBe('14:30:00')
    expect(parseTimeOfDay('9:05:07')).toBe('09:05:07')
    expect(parseTimeOfDay('2:30 pm')).toBe('14:30:00')
    expect(parseTimeOfDay('12:00 am')).toBe('00:00:00')
  })
  it('rejects', () => {
    expect(parseTimeOfDay('25:00')).toBeNull()
    expect(parseTimeOfDay('noon')).toBeNull()
  })
})

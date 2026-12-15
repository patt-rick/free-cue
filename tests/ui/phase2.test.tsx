// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { detectHeader, durationCell, guessField, mapRows, parseDelimited, timeCell, typeFrom } from '../../src/web/lib/import/parse'
import { soundFor, useSoundCues } from '../../src/web/lib/sound'
import { reportCsv } from '../../src/web/screens/control/ReportDialog'
import type { CueEvent, SoundSettings } from '../../src/shared/types'

describe('import parsing', () => {
  it('parses CSV with quotes, TSV and semicolons', () => {
    expect(parseDelimited('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']])
    expect(parseDelimited('Cue\tName\tDuration\r\nQ1\tWelcome\t5:00\r\n')).toEqual([['Cue', 'Name', 'Duration'], ['Q1', 'Welcome', '5:00']])
    expect(parseDelimited('a;b;c\n1;2;3')).toEqual([['a', 'b', 'c'], ['1', '2', '3']])
    expect(parseDelimited('﻿Name\nx')).toEqual([['Name'], ['x']])
  })

  it('detects headers and guesses fields', () => {
    expect(detectHeader([['Cue', 'Session', 'Length'], ['1', 'Hi', '5']])).toBe(true)
    expect(detectHeader([['Q1', 'Welcome', '5:00']])).toBe(false)
    expect(['Cue', 'Title', 'Duration', 'Start time', 'Ends', 'Notes', 'Whatever'].map(guessField)).toEqual([
      'cue', 'name', 'duration', 'startTime', 'endTime', 'notes', 'ignore',
    ])
    expect(typeFrom('Heading')).toBe('text')
    expect(typeFrom('count up')).toBe('countup')
  })

  it('reads durations: strings, the 4:30 option, Excel day fractions and minutes', () => {
    expect(durationCell('4:30', 'ms')).toBe(270_000)
    expect(durationCell('4:30', 'hm')).toBe(16_200_000)
    expect(durationCell(0.25, 'ms')).toBe(21_600_000)
    expect(durationCell(15, 'ms')).toBe(900_000)
    expect(durationCell(new Date(Date.UTC(1899, 11, 30, 0, 12, 0)), 'ms')).toBe(720_000)
    expect(timeCell(0.5)).toBe('12:00:00')
    expect(timeCell('9:05')).toBe('09:05:00')
  })

  it('maps rows: types inferred, start times forced or planned, errors reported', () => {
    const fields = ['cue', 'name', 'duration', 'startTime'] as const
    const data = [
      ['Q1', 'Welcome', '5:00', '09:00'],
      ['', 'Morning session', '', ''],
      ['Q2', 'Keynote', 'soon', ''],
    ]
    const forced = mapRows(data, [...fields], { colonAs: 'ms', startTimes: 'force' })
    expect(forced.rows[0]).toMatchObject({ type: 'countdown', durationMs: 300_000, forceStart: true, startTime: '09:00:00' })
    expect(forced.rows[1]).toMatchObject({ type: 'text', name: 'Morning session' })
    expect(forced.errors.map((e) => e.line)).toContain(3)
    const planned = mapRows(data, [...fields], { colonAs: 'ms', startTimes: 'plan' })
    expect(planned.rows[0].forceStart).toBeUndefined()
    expect(planned.scheduleStart).toBe('09:00:00')
  })
})

describe('sound cues', () => {
  const sounds: SoundSettings = { start: 'chime', alert1: null, alert2: 'beep', end: 'bell', volume: 50 }
  const ev = (type: CueEvent['type']): CueEvent => ({ listId: 'L', type, t: 0, rowId: 'a', cue: '', name: '', remainingMs: 0 })

  it('maps events to the configured sounds', () => {
    expect(soundFor(ev('start'), sounds)).toBe('chime')
    expect(soundFor(ev('alert1'), sounds)).toBeNull()
    expect(soundFor(ev('zero'), sounds)).toBe('bell')
    expect(soundFor(ev('pause'), sounds)).toBeNull()
  })

  it('plays only when an event arrives, never on mount', () => {
    let emit: (e: CueEvent) => void = () => {}
    const onEvent = (cb: (e: CueEvent) => void) => {
      emit = cb
      return () => {}
    }
    const play = vi.fn()
    renderHook(() => useSoundCues(true, onEvent, sounds, play))
    expect(play).not.toHaveBeenCalled()
    act(() => emit(ev('alert2')))
    expect(play).toHaveBeenCalledWith('beep', 50)
  })
})

describe('report CSV', () => {
  it('formats planned vs actual with signed differences', () => {
    const csv = reportCsv(
      {
        rows: [
          {
            rowId: 'a', cue: 'Q1', name: 'Welcome, all', plannedStart: 0, plannedDuration: 300_000, actualStart: 60_000,
            actualEnd: 420_000, actualDuration: 360_000, overUnder: 60_000, startDelta: 60_000, running: false,
          },
        ],
        totalPlanned: 300_000,
        totalActual: 360_000,
        totalOverUnder: 60_000,
      },
      0,
    )
    const line = csv.split('\r\n')[1]
    expect(line).toBe('Q1,"Welcome, all",00:00:00,00:01:00,+00:01:00,00:05:00,00:06:00,+00:01:00,00:07:00')
  })
})

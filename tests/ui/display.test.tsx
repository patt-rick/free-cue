// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { newList } from '../../src/shared/defaults'
import type { PublicList, Row } from '../../src/shared/types'
import { DisplayView } from '../../src/web/screens/display/Display'
import { activeView } from '../../src/web/lib/view'
import { estimateOffset } from '../../src/web/api/clock'
import { parseRoute } from '../../src/web/App'

const row = (p: Partial<Row> = {}): Row => ({
  id: 'a', cue: '', name: 'Keynote', type: 'countdown', durationMs: 60_000, endTime: null,
  alert1Ms: 40_000, alert2Ms: 20_000, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, ...p,
})

function list(p: Partial<PublicList> = {}): PublicList {
  const { undo: _u, redo: _r, log: _l, forceFired: _f, lastImportId: _i, ...rest } = newList('L')
  return { ...rest, canUndo: false, canRedo: false, logSize: 0, rows: [row()], nextRowId: 'a', ...p }
}
const running = (startedAt = 0) => ({ rowId: 'a', startedAt, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0 })
const settings = {
  port: 4410, configuredPort: 4410, pinSet: false, fullscreenDisplayId: null, serverUtcOffsetMin: 0, activeListId: null,
  outputs: { fullscreen: null, presenter: null, preview: null, ndi: [] },
}

function show(l: PublicList, now: number, output: string | null = null) {
  return render(<DisplayView list={l} settings={settings} status="ok" now={now} output={output} />)
}
const root = () => document.querySelector('.fc-display') as HTMLElement

describe('DisplayView', () => {
  it('idle shows the cued row duration in the idle state', () => {
    show(list(), 0)
    expect(root().dataset.state).toBe('idle')
    expect(screen.getByTestId('digits').textContent).toBe('1:00')
  })

  it('running is white on black', () => {
    show(list({ run: running() }), 5_000)
    expect(root().dataset.state).toBe('normal')
    expect(root().style.background).toBe('rgb(0, 0, 0)')
    expect(screen.getByTestId('digits').textContent).toBe('0:55')
  })

  it('alert 1 turns the whole background orange', () => {
    show(list({ run: running() }), 25_000)
    expect(root().dataset.state).toBe('alert1')
    expect(root().style.background).toBe('rgb(255, 140, 0)')
  })

  it('overtime shows a plus', () => {
    show(list({ rows: [row({ endAction: 'overtime' })], run: { ...running(), overtimeNotified: true } }), 69_000)
    expect(root().dataset.state).toBe('overtime')
    expect(screen.getByTestId('digits').textContent).toBe('+0:09')
  })

  it('hidden renders no digits', () => {
    show(list({ run: running(), hidden: true }), 1_000)
    expect(root().dataset.state).toBe('hidden')
    expect(screen.queryByTestId('digits')).toBeNull()
  })

  it('a full-screen message replaces the digits', () => {
    show(list({ run: running(), message: { text: 'Wrap up', visible: true, mode: 'full' } }), 1_000)
    expect(screen.queryByTestId('digits')).toBeNull()
    expect(screen.getByText('Wrap up').textContent).toBe('Wrap up')
  })

  it('NDI with alpha draws a transparent background', () => {
    const l = list({ run: running() })
    l.style = { ...l.style, ndiAlpha: true }
    show(l, 1_000, 'ndi')
    expect(root().style.background).not.toContain('rgb(0, 0, 0)')
    expect(['transparent', 'none']).toContain(root().style.background)
  })
})

describe('activeView prediction', () => {
  it('a hold row just past zero shows 0:00, not +0:00, before the engine tick arrives', () => {
    const v = activeView(list({ run: running() }), 60_300)
    expect(v.view.displayMs).toBe(0)
    expect(v.view.state).toBe('alert2')
  })
  it('an overtime row past zero is not clamped', () => {
    const v = activeView(list({ rows: [row({ endAction: 'overtime' })], run: running() }), 60_300)
    expect(v.view.displayMs).toBe(-300)
  })
})

describe('clock offset and routes', () => {
  it('estimates the server offset from the lowest-RTT samples', () => {
    const samples = [
      { t0: 0, t1: 20, server: 1010 },
      { t0: 100, t1: 300, server: 1300 },
      { t0: 400, t1: 410, server: 1405 },
      { t0: 500, t1: 512, server: 1506 },
    ]
    const off = estimateOffset(samples)
    expect(off).toBeGreaterThan(995)
    expect(off).toBeLessThan(1005)
  })
  it('parses hash routes', () => {
    expect(parseRoute('#/display?list=abc&output=ndi')).toEqual({ screen: 'display', listId: 'abc', output: 'ndi' })
    expect(parseRoute('')).toEqual({ screen: 'control', listId: null, output: null })
  })
})

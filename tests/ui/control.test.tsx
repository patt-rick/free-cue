// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { newList } from '../../src/shared/defaults'
import type { PublicList, Row } from '../../src/shared/types'
import { handleShortcut, type ShortcutDeps } from '../../src/web/screens/control/useShortcuts'
import { validate } from '../../src/web/screens/control/RowDialog'
import { applies } from '../../src/web/screens/control/CueGrid'
import { runPreset } from '../../src/web/screens/presenter/Presenter'
import { humanError } from '../../src/web/screens/control/Control'
import { autoMonitorLabel } from '../../src/web/screens/control/OutputBar'

const row = (id: string, p: Partial<Row> = {}): Row => ({
  id, cue: '', name: id, type: 'countdown', durationMs: 60_000, endTime: null,
  alert1Ms: null, alert2Ms: null, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, autoMessage: '', autoMessagePct: null, ...p,
})
function list(p: Partial<PublicList> = {}): PublicList {
  const { undo: _u, redo: _r, log: _l, forceFired: _f, lastImportId: _i, ...rest } = newList('L')
  return { ...rest, canUndo: false, canRedo: false, logSize: 0, rows: [row('a'), row('b')], nextRowId: 'a', ...p }
}
function deps(p: Partial<ShortcutDeps> = {}): ShortcutDeps {
  return {
    enabled: true,
    list: list(),
    selected: [],
    setSelected: vi.fn(),
    send: vi.fn(async () => ({ ok: true })),
    addRow: vi.fn(),
    editRow: vi.fn(),
    ...p,
  }
}
const key = (init: KeyboardEventInit & { target?: EventTarget }) => {
  const e = new KeyboardEvent('keydown', init)
  if (init.target) Object.defineProperty(e, 'target', { value: init.target })
  return e
}

describe('keyboard shortcuts', () => {
  it('Space starts, or resumes when paused', () => {
    const d = deps()
    handleShortcut(key({ key: ' ' }), d)
    expect(d.send).toHaveBeenCalledWith({ type: 'start' })
    const p = deps({ list: list({ run: { rowId: 'a', startedAt: 0, pausedAt: 5, accumulatedPauseMs: 0, adjustMs: 0 } }) })
    handleShortcut(key({ key: ' ' }), p)
    expect(p.send).toHaveBeenCalledWith({ type: 'resume' })
  })
  it('Shift+Space pauses a running timer but not a held one', () => {
    const r = deps({ list: list({ run: { rowId: 'a', startedAt: 0, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0 } }) })
    handleShortcut(key({ key: ' ', shiftKey: true }), r)
    expect(r.send).toHaveBeenCalledWith({ type: 'pause' })
    const h = deps({ list: list({ run: { rowId: 'a', startedAt: 0, pausedAt: 60_000, accumulatedPauseMs: 0, adjustMs: 0, ended: true } }) })
    handleShortcut(key({ key: ' ', shiftKey: true }), h)
    expect(h.send).not.toHaveBeenCalled()
  })
  it('Del deletes the selection, Ctrl+B hides, Alt+3 adds an end time row', () => {
    const d = deps({ selected: ['a', 'b'] })
    handleShortcut(key({ key: 'Delete' }), d)
    expect(d.send).toHaveBeenCalledWith({ type: 'deleteRows', ids: ['a', 'b'] })
    handleShortcut(key({ key: 'b', ctrlKey: true }), d)
    expect(d.send).toHaveBeenCalledWith({ type: 'toggleHidden' })
    handleShortcut(key({ key: '3', code: 'Digit3', altKey: true }), d)
    expect(d.addRow).toHaveBeenCalledWith('endtime')
  })
  it('is ignored while typing in an input', () => {
    const d = deps()
    const input = document.createElement('input')
    expect(handleShortcut(key({ key: ' ', target: input }), d)).toBe(false)
    expect(d.send).not.toHaveBeenCalled()
  })
})

describe('row dialog validation', () => {
  const base = {
    type: 'countdown' as const, cue: '', name: 'x', duration: '5:00', endTime: '', alert1On: true, alert1: '1:00',
    alert2On: false, alert2: '0:30', endAction: 'hold' as const, duplicates: '1', speed: '100', forceStart: false, startTime: '',
    autoMessageOn: false, autoMessagePct: '80', autoMessage: '',
  }
  it('parses a valid countdown', () => {
    const r = validate(base)
    expect(r.fields?.durationMs).toBe(300_000)
    expect(r.fields?.alert1Ms).toBe(60_000)
    expect(r.fields?.alert2Ms).toBeNull()
  })
  it('validates the auto message', () => {
    expect(validate({ ...base, autoMessageOn: true, autoMessage: 'Wrap up', autoMessagePct: '75' }).fields?.autoMessagePct).toBe(75)
    expect(validate({ ...base, autoMessageOn: true, autoMessage: 'Wrap up', autoMessagePct: '100' }).errors.autoMessagePct).toBeTruthy()
    expect(validate({ ...base, autoMessageOn: true, autoMessage: ' ', autoMessagePct: '50' }).errors.autoMessage).toBeTruthy()
    expect(validate({ ...base, type: 'countup', autoMessageOn: true, autoMessage: 'x', autoMessagePct: '50' }).fields?.autoMessagePct).toBeNull()
  })
  it('rejects a bad duration and a bad end time', () => {
    expect(validate({ ...base, duration: 'abc' }).errors.duration).toBeTruthy()
    expect(validate({ ...base, type: 'endtime', endTime: '25:00' }).errors.endTime).toBeTruthy()
  })
})

describe('grid column rules', () => {
  it('marks columns that do not apply', () => {
    expect(applies('text', 'duration')).toBe(false)
    expect(applies('text', 'name')).toBe(true)
    expect(applies('spacer', 'start')).toBe(false)
    expect(applies('endtime', 'duration')).toBe(false)
    expect(applies('endtime', 'end')).toBe(true)
    expect(applies('countdown', 'alert2')).toBe(true)
  })
})

describe('presenter presets', () => {
  it('sets the cued countdown duration then starts it', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    await runPreset(list(), 20, send)
    expect(send).toHaveBeenNthCalledWith(1, { type: 'updateRow', id: 'a', patch: { durationMs: 1_200_000 } })
    expect(send).toHaveBeenNthCalledWith(2, { type: 'start', rowId: 'a' })
  })
  it('creates a countdown when the list has none', async () => {
    const send = vi.fn(async (c: { type: string }) => (c.type === 'addRow' ? { ok: true, id: 'new' } : { ok: true }))
    await runPreset(list({ rows: [], nextRowId: null }), 10, send)
    expect(send).toHaveBeenNthCalledWith(2, { type: 'start', rowId: 'new' })
  })
})

describe('errors', () => {
  it('maps engine codes to sentences', () => {
    expect(humanError('end of list')).toMatch(/no next timer/)
    expect(humanError('weird')).toBe('weird')
  })
})

describe('fullscreen monitor picker', () => {
  it('names what Auto will do', () => {
    expect(autoMonitorLabel([])).toBe('Auto')
    expect(autoMonitorLabel([{ primary: true, label: 'Main' }])).toBe('Auto (this screen, no second screen connected)')
    expect(autoMonitorLabel([{ primary: true, label: 'Main' }, { primary: false, label: 'TV (1920×1080)' }])).toBe('Auto (second screen: TV (1920×1080))')
  })
})

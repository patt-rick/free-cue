import { describe, expect, it } from 'vitest'
import { applyCommand, type ListCommand } from '../../src/engine/reducer'
import { tickList as tickRaw } from '../../src/engine/endActions'
const tickList = (l: ListState, c: { now: number; offsetMin: number }) => tickRaw(l, c).list
import { newList } from '../../src/shared/defaults'
import { computeTimer } from '../../src/shared/timing'
import type { EndAction, ListState, Row } from '../../src/shared/types'

const ctx = (now: number) => ({ now, offsetMin: 0 })
const r = (id: string, p: Partial<Row> = {}): Row => ({
  id, cue: '', name: id, type: 'countdown', durationMs: 10_000, endTime: null,
  alert1Ms: null, alert2Ms: null, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, autoMessage: '', autoMessagePct: null, ...p,
})
function list(rows: Row[], p: Partial<ListState> = {}): ListState {
  return { ...newList('L'), rows, ...p }
}
function apply(l: ListState, cmd: ListCommand, now = 0) {
  const res = applyCommand(l, cmd, ctx(now))
  return res
}
const view = (l: ListState, now: number) =>
  computeTimer(l.rows.find((x) => x.id === l.run?.rowId) ?? null, l.run, now)

describe('reducer: transport', () => {
  it('start with no args skips a leading text row and cues the next runnable', () => {
    const l = apply(list([r('t', { type: 'text' }), r('a'), r('s', { type: 'spacer' }), r('b')]), { type: 'start' }).list
    expect(l.run?.rowId).toBe('a')
    expect(l.nextRowId).toBe('b')
  })

  it('refuses to start a spacer', () => {
    expect(apply(list([r('s', { type: 'spacer' })]), { type: 'start', rowId: 's' }).error).toBe('not runnable')
  })

  it('start on the last row then start again reports end of list instead of jumping to row 1', () => {
    let l = apply(list([r('a'), r('b')]), { type: 'start', rowId: 'b' }).list
    expect(l.nextRowId).toBeNull()
    expect(apply(l, { type: 'start' }).error).toBe('end of list')
    l = apply(l, { type: 'stop' }).list
    expect(l.run).toBeNull()
  })

  it('pause/resume accumulates the paused time', () => {
    let l = apply(list([r('a')]), { type: 'start' }, 0).list
    l = apply(l, { type: 'pause' }, 2_000).list
    l = apply(l, { type: 'resume' }, 7_000).list
    expect(l.run?.accumulatedPauseMs).toBe(5_000)
    expect(view(l, 8_000).displayMs).toBe(7_000)
  })

  it('+1 min adds remaining time on countdown and count up', () => {
    let a = apply(list([r('a')]), { type: 'start' }, 0).list
    a = apply(a, { type: 'adjust', ms: 60_000 }, 1_000).list
    expect(view(a, 1_000).remainingMs).toBe(69_000)
    let b = apply(list([r('b', { type: 'countup' })]), { type: 'start' }, 0).list
    b = apply(b, { type: 'adjust', ms: 60_000 }, 1_000).list
    expect(view(b, 1_000).remainingMs).toBe(69_000)
  })

  it('a held timer given +1 min keeps running', () => {
    let l = apply(list([r('a')]), { type: 'start' }, 0).list
    l = tickList(l, ctx(10_050))
    expect(l.run?.ended).toBe(true)
    l = apply(l, { type: 'adjust', ms: 60_000 }, 12_000).list
    expect(l.run?.ended).toBe(false)
    expect(view(l, 12_000).remainingMs).toBe(60_000)
    expect(view(l, 13_000).remainingMs).toBe(59_000)
  })

  it('start after a hold advances to the cued row, resume is refused', () => {
    let l = apply(list([r('a'), r('b')]), { type: 'start' }, 0).list
    l = tickList(l, ctx(10_100))
    expect(apply(l, { type: 'resume' }, 11_000).error).toBe('not paused')
    l = apply(l, { type: 'start' }, 11_000).list
    expect(l.run?.rowId).toBe('b')
  })

  it('every success bumps rev; failures do not', () => {
    const l = list([r('a')])
    expect(apply(l, { type: 'start' }).list.rev).toBe(l.rev + 1)
    expect(apply(l, { type: 'pause' }).list.rev).toBe(l.rev)
  })
})

describe('reducer: edits', () => {
  it('deleting the running row clears the run', () => {
    let l = apply(list([r('a'), r('b')]), { type: 'start' }).list
    l = apply(l, { type: 'deleteRows', ids: ['a'] }).list
    expect(l.run).toBeNull()
    expect(l.nextRowId).toBe('b')
  })

  it('deleting the cued row re-cues the following one', () => {
    let l = apply(list([r('a'), r('b'), r('c')]), { type: 'start' }).list
    l = apply(l, { type: 'deleteRows', ids: ['b'] }).list
    expect(l.nextRowId).toBe('c')
  })

  it('add → undo → redo', () => {
    const l0 = list([r('a')])
    const added = apply(l0, { type: 'addRow', rowType: 'countdown', afterId: 'a' })
    expect(added.id).toBeTruthy()
    expect(added.list.rows).toHaveLength(2)
    const undone = apply(added.list, { type: 'undo' }).list
    expect(undone.rows.map((x) => x.id)).toEqual(['a'])
    const redone = apply(undone, { type: 'redo' }).list
    expect(redone.rows).toHaveLength(2)
  })

  it('updateRow on an unknown id fails', () => {
    expect(apply(list([]), { type: 'updateRow', id: 'x', patch: { name: 'n' } }).error).toBe('no row')
  })

  it('changing the running row type stops the run and keeps it cued', () => {
    let l = apply(list([r('a'), r('b')]), { type: 'start' }).list
    l = apply(l, { type: 'updateRow', id: 'a', patch: { type: 'endtime' } }).list
    expect(l.run).toBeNull()
    expect(l.rows[0].endTime).toBe('00:00:00')
  })

  it('importList replaces rows with fresh ids, clears the run and history', () => {
    let l = apply(list([r('a')]), { type: 'start' }).list
    l = apply(l, { type: 'importList', file: { version: 1, list: { name: 'X', rows: [r('z')], autoSchedule: true, scheduleStart: null } } }).list
    expect(l.run).toBeNull()
    expect(l.rows[0].id).not.toBe('z')
    expect(l.nextRowId).toBe(l.rows[0].id)
    expect(l.autoSchedule).toBe(true)
    expect(l.undo).toEqual([])
  })

  it('setStyle merges colours per state', () => {
    const l = apply(list([]), { type: 'setStyle', patch: { colors: { alert1: { bg: '#123456' } } } }).list
    expect(l.style.colors.alert1).toEqual({ bg: '#123456', fg: '#ffffff' })
    expect(l.style.colors.alert2.bg).toBe('#E8240C')
  })
})

describe('end actions', () => {
  const started = (endAction: EndAction, extra: Row[] = []) =>
    apply(list([r('a', { endAction }), ...extra]), { type: 'start', rowId: 'a' }, 0).list

  it('hold freezes at exactly zero', () => {
    const l = tickList(started('hold'), ctx(10_050))
    expect(l.run?.ended).toBe(true)
    expect(l.run?.pausedAt).toBe(10_000)
    expect(view(l, 20_000).displayMs).toBe(0)
  })

  it('overtime keeps counting', () => {
    const l = tickList(started('overtime'), ctx(10_050))
    expect(l.run?.overtimeNotified).toBe(true)
    expect(view(l, 12_000).displayMs).toBe(-2_000)
    expect(tickList(l, ctx(12_000))).toBe(l)
  })

  it('repeat restarts from the exact end instant', () => {
    const l = tickList(started('repeat'), ctx(10_050))
    expect(l.run?.startedAt).toBe(10_000)
    expect(view(l, 10_050).remainingMs).toBe(9_950)
  })

  it('repeat catches up whole periods after a long gap', () => {
    const l = tickList(started('repeat'), ctx(35_000))
    expect(l.run?.startedAt).toBe(30_000)
  })

  it('startNext starts the next row at the exact end instant (no drift)', () => {
    const l = tickList(started('startNext', [r('b', { durationMs: 5_000 })]), ctx(10_080))
    expect(l.run?.rowId).toBe('b')
    expect(l.run?.startedAt).toBe(10_000)
  })

  it('startNext on the last row holds', () => {
    const l = tickList(started('startNext'), ctx(10_080))
    expect(l.run?.ended).toBe(true)
  })

  it('stop clears the run and cues the next row', () => {
    const l = tickList(started('stop', [r('b')]), ctx(10_080))
    expect(l.run).toBeNull()
    expect(l.nextRowId).toBe('b')
  })

  it('nothing to do returns the same reference', () => {
    const l = started('hold')
    expect(tickList(l, ctx(5_000))).toBe(l)
  })
})

describe('review regressions', () => {
  it('startNext honours a manual Set Next', () => {
    let l = apply(list([r('a', { endAction: 'startNext' }), r('b'), r('c'), r('d')]), { type: 'start', rowId: 'a' }, 0).list
    l = apply(l, { type: 'setNext', rowId: 'd' }, 1_000).list
    l = tickList(l, ctx(10_050))
    expect(l.run?.rowId).toBe('d')
  })

  it('undo that changes the running row type stops the run instead of firing its end action', () => {
    let l = list([r('e', { type: 'endtime', endTime: '00:10:00', endAction: 'startNext' }), r('b')])
    l = apply(l, { type: 'updateRow', id: 'e', patch: { type: 'countdown', durationMs: 60_000 } }).list
    l = apply(l, { type: 'start', rowId: 'e' }, 0).list
    l = apply(l, { type: 'undo' }, 1_000).list
    expect(l.rows[0].type).toBe('endtime')
    expect(l.run).toBeNull()
    expect(l.nextRowId).toBe('e')
  })

  it('moving a row keeps a manual Set Next', () => {
    let l = apply(list([r('a'), r('b'), r('c'), r('d')]), { type: 'start', rowId: 'a' }).list
    l = apply(l, { type: 'setNext', rowId: 'd' }).list
    l = apply(l, { type: 'moveRow', id: 'c', toIndex: 1 }).list
    expect(l.nextRowId).toBe('d')
  })

  it('±1 min is refused on a stopwatch, and count up never shows negative elapsed', () => {
    const sw = apply(list([r('s', { type: 'stopwatch' })]), { type: 'start' }).list
    expect(apply(sw, { type: 'adjust', ms: 60_000 }).error).toBe('not adjustable')
    let cu = apply(list([r('u', { type: 'countup' })]), { type: 'start' }, 0).list
    cu = apply(cu, { type: 'adjust', ms: 60_000 }, 10_000).list
    expect(view(cu, 10_000).displayMs).toBe(0)
  })

  it('pausing an end time row does not move its time-of-day target', () => {
    let l = apply(list([r('e', { type: 'endtime', endTime: '00:10:00' })]), { type: 'start' }, 0).list
    const target = l.run!.scheduledEndAt
    l = apply(l, { type: 'pause' }, 60_000).list
    l = apply(l, { type: 'resume' }, 120_000).list
    expect(l.run!.scheduledEndAt).toBe(target)
    expect(view(l, 120_000).remainingMs).toBe(480_000)
  })
})

describe('auto message and message size', () => {
  it('a size patch keeps the other sizes, including message', async () => {
    const { StylePatchSchema } = await import('../../src/shared/protocol')
    const parsed = StylePatchSchema.parse({ size: { digits: 120 } })
    expect(parsed.size).toEqual({ digits: 120 })
  })
  it('stored styles without a message size read as 100', async () => {
    const { DisplayStyleSchema } = await import('../../src/shared/protocol')
    const { defaultStyle } = await import('../../src/shared/defaults')
    const old = defaultStyle() as unknown as Record<string, unknown>
    old.size = { digits: 100, name: 100, clock: 100 }
    expect(DisplayStyleSchema.parse(old).size.message).toBe(100)
  })
  it('sanitizeRow drops the percent when the row is no longer a countdown', async () => {
    const { sanitizeRow } = await import('../../src/engine/reducer')
    expect(sanitizeRow(r('a', { type: 'countup', autoMessage: 'x', autoMessagePct: 50 })).autoMessagePct).toBeNull()
    expect(sanitizeRow(r('a', { type: 'countdown', autoMessage: 'x', autoMessagePct: 50 })).autoMessagePct).toBe(50)
    expect(sanitizeRow(r('a', { type: 'countdown', autoMessage: '  ', autoMessagePct: 50 })).autoMessagePct).toBeNull()
  })
  it('stored rows from older versions get the auto message defaults', async () => {
    const { StoredRowSchema } = await import('../../src/shared/protocol')
    const { autoMessage: _a, autoMessagePct: _p, ...old } = r('a')
    const parsed = StoredRowSchema.parse(old)
    expect(parsed.autoMessage).toBe('')
    expect(parsed.autoMessagePct).toBeNull()
  })
})

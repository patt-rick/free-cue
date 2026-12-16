import { describe, expect, it, vi } from 'vitest'
import { applyCommand, type ListCommand } from '../../src/engine/reducer'
import { tickList, localKey } from '../../src/engine/endActions'
import { Engine } from '../../src/engine/engine'
import { buildReport } from '../../src/engine/report'
import { newList, newShow } from '../../src/shared/defaults'
import { planSchedule } from '../../src/shared/schedule'
import { computeTimer } from '../../src/shared/timing'
import type { CueEvent, ListState, Row } from '../../src/shared/types'

const ctx = (now: number) => ({ now, offsetMin: 0 })
const r = (id: string, p: Partial<Row> = {}): Row => ({
  id, cue: id.toUpperCase(), name: id, type: 'countdown', durationMs: 10_000, endTime: null,
  alert1Ms: null, alert2Ms: null, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, autoMessage: '', autoMessagePct: null, ...p,
})
const list = (rows: Row[], p: Partial<ListState> = {}): ListState => ({ ...newList('L'), rows, ...p })
const apply = (l: ListState, cmd: ListCommand, now = 0) => applyCommand(l, cmd, ctx(now))
const view = (l: ListState, now: number) => computeTimer(l.rows.find((x) => x.id === l.run?.rowId) ?? null, l.run, now)
const at = (h: number, m: number, s = 0) => Date.UTC(2026, 0, 10, h, m, s)

describe('speed', () => {
  it('a row speed of 150% counts 15 s in 10 s real time', () => {
    const l = apply(list([r('a', { durationMs: 60_000, speed: 150 })]), { type: 'start' }, 0).list
    expect(view(l, 10_000).remainingMs).toBe(45_000)
  })

  it('changing speed mid-run keeps the counter continuous', () => {
    let l = apply(list([r('a', { durationMs: 60_000 })]), { type: 'start' }, 0).list
    const before = view(l, 10_000).remainingMs
    l = apply(l, { type: 'adjustSpeed', delta: 50 }, 10_000).list
    expect(view(l, 10_000).remainingMs).toBe(before)
    expect(view(l, 12_000).remainingMs).toBe(47_000)
    expect(l.run?.speed).toBe(150)
  })

  it('endsAt follows the speed', () => {
    let l = apply(list([r('a', { durationMs: 60_000 })]), { type: 'start' }, 0).list
    l = apply(l, { type: 'setSpeed', percent: 50 }, 0).list
    expect(view(l, 0).endsAt).toBe(120_000)
  })

  it('speed while paused keeps the pause', () => {
    let l = apply(list([r('a', { durationMs: 60_000 })]), { type: 'start' }, 0).list
    l = apply(l, { type: 'pause' }, 10_000).list
    l = apply(l, { type: 'setSpeed', percent: 120 }, 20_000).list
    expect(view(l, 30_000).remainingMs).toBe(50_000)
    l = apply(l, { type: 'resume' }, 30_000).list
    expect(view(l, 40_000).remainingMs).toBe(38_000)
  })

  it('clamps, and refuses end time, clock and held runs', () => {
    let l = apply(list([r('a', { durationMs: 60_000 })]), { type: 'start' }, 0).list
    l = apply(l, { type: 'adjustSpeed', delta: 140 }, 0).list
    expect(l.run?.speed).toBe(150)
    const e = apply(list([r('e', { type: 'endtime', endTime: '00:10:00' })]), { type: 'start' }).list
    expect(apply(e, { type: 'adjustSpeed', delta: 5 }).error).toBe('not adjustable')
    let h = apply(list([r('h')]), { type: 'start' }, 0).list
    h = tickList(h, ctx(10_050)).list
    expect(apply(h, { type: 'adjustSpeed', delta: 5 }, 11_000).error).toBe('not running')
  })

  it('a stopwatch accepts speed', () => {
    const l = apply(list([r('s', { type: 'stopwatch' })]), { type: 'start' }, 0).list
    expect(apply(l, { type: 'setSpeed', percent: 150 }, 0).error).toBeUndefined()
  })

  it('a 15 s row at 150% ends after 10 s real time', () => {
    let l = apply(list([r('a', { durationMs: 15_000, speed: 150, endAction: 'stop' }), r('b')]), { type: 'start', rowId: 'a' }, 0).list
    expect(tickList(l, ctx(9_900)).list).toBe(l)
    l = tickList(l, ctx(10_050)).list
    expect(l.run).toBeNull()
  })
})

describe('force start', () => {
  const fs = (startTime: string, p: Partial<Row> = {}) => r('f', { forceStart: true, startTime, ...p })

  it('fires from idle exactly at its time, once', () => {
    const l0 = list([r('a'), fs('09:00:00')])
    const t1 = tickList(l0, ctx(at(9, 0, 0) + 80))
    expect(t1.list.run?.rowId).toBe('f')
    expect(t1.list.run?.startedAt).toBe(at(9, 0))
    expect(t1.log.map((e) => e.type)).toEqual(['forceStart'])
    const t2 = tickList(t1.list, ctx(at(9, 0, 1)))
    expect(t2.list).toBe(t1.list)
  })

  it('fires while another row is paused, logging a stop for it', () => {
    let l = apply(list([r('a', { durationMs: 3_600_000 }), fs('09:00:00')]), { type: 'start', rowId: 'a' }, at(8, 30)).list
    l = apply(l, { type: 'pause' }, at(8, 50)).list
    const t = tickList(l, ctx(at(9, 0, 0) + 10))
    expect(t.list.run?.rowId).toBe('f')
    expect(t.log.map((e) => e.type)).toEqual(['stop', 'forceStart'])
  })

  it('does not fire more than a minute late, and does not restart a row already running', () => {
    expect(tickList(list([fs('09:00:00')]), ctx(at(9, 1, 30))).list.run).toBeNull()
    const running = apply(list([fs('09:00:00')]), { type: 'start', rowId: 'f' }, at(8, 59, 30)).list
    const t = tickList(running, ctx(at(9, 0, 1)))
    expect(t.list.run?.startedAt).toBe(at(8, 59, 30))
    expect(t.list.forceFired.f).toBe(localKey(at(9, 0), 0))
  })

  it('fires again on the next day', () => {
    const day1 = tickList(list([fs('09:00:00')]), ctx(at(9, 0, 0))).list
    const stopped = apply(day1, { type: 'stop' }, at(9, 0, 5)).list
    const day2 = tickList(stopped, ctx(at(9, 0, 0) + 86_400_000)).list
    expect(day2.run?.startedAt).toBe(at(9, 0) + 86_400_000)
  })

  it('when two are due, the latest starts and both are marked', () => {
    const l = list([fs('09:00:00'), r('g', { forceStart: true, startTime: '09:00:30' })])
    const t = tickList(l, ctx(at(9, 0, 40))).list
    expect(t.run?.rowId).toBe('g')
    expect(Object.keys(t.forceFired).sort()).toEqual(['f', 'g'])
  })
})

describe('cue, messages and rows', () => {
  it('moveNext skips text rows in both directions', () => {
    let l = list([r('a'), r('t', { type: 'text' }), r('b'), r('c')], { nextRowId: 'a' })
    l = apply(l, { type: 'moveNext', dir: 1 }).list
    expect(l.nextRowId).toBe('b')
    l = apply(l, { type: 'moveNext', dir: -1 }).list
    expect(l.nextRowId).toBe('a')
    expect(apply(l, { type: 'moveNext', dir: -1 }).error).toBe('start of list')
  })

  it('presets dedupe; showing a message records history', () => {
    let l = list([])
    l = apply(l, { type: 'addMessagePreset', text: 'Wrap up' }).list
    expect(apply(l, { type: 'addMessagePreset', text: 'Wrap up' }).error).toBe('preset exists')
    l = apply(l, { type: 'showMessageText', text: 'Wrap up' }).list
    l = apply(l, { type: 'showMessageText', text: 'Five minutes' }).list
    l = apply(l, { type: 'showMessageText', text: 'Wrap up' }).list
    expect(l.message).toMatchObject({ text: 'Wrap up', visible: true })
    expect(l.messageHistory).toEqual(['Wrap up', 'Five minutes'])
    l = apply(l, { type: 'removeMessagePreset', index: 0 }).list
    expect(l.messagePresets).toEqual([])
  })

  it('appendRows chunks with one import id are one undo step; replace clears first', () => {
    let l = list([r('old')])
    l = apply(l, { type: 'appendRows', rows: [{ type: 'countdown', name: 'one' }], replace: true, importId: 'imp1' }).list
    l = apply(l, { type: 'appendRows', rows: [{ type: 'text', name: 'two' }], replace: true, importId: 'imp1' }).list
    expect(l.rows.map((x) => x.name)).toEqual(['one', 'two'])
    l = apply(l, { type: 'undo' }).list
    expect(l.rows.map((x) => x.id)).toEqual(['old'])
  })

  it('appendRows refuses to exceed the row cap', () => {
    const many = Array.from({ length: 2000 }, (_, i) => r(`r${i}`))
    expect(apply(list(many), { type: 'appendRows', rows: [{ type: 'countdown' }], replace: false, importId: 'x' }).error).toBe('too many rows')
  })
})

describe('auto schedule with force start and speed', () => {
  it('force-start rows anchor the plan; speed changes planned real time', () => {
    const p = planSchedule(
      [r('a', { durationMs: 600_000, speed: 150 }), r('f', { durationMs: 600_000, forceStart: true, startTime: '10:00:00' })],
      '09:00:00', at(8, 0), 0,
    )
    expect(p.a).toEqual({ start: at(9, 0), end: at(9, 0) + 400_000 })
    expect(p.f).toEqual({ start: at(10, 0), end: at(10, 10) })
  })
})

describe('engine: log, events, settings', () => {
  function engine(t: { now: number }) {
    return new Engine({ initial: newShow(), now: () => t.now, offsetMin: () => 0 })
  }

  it('logs transport commands and emits cue events, including alert and zero crossings', () => {
    const t = { now: 0 }
    const e = engine(t)
    const events: CueEvent[] = []
    e.on('event', (ev) => events.push(ev))
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 10_000, alert1Ms: 5_000, alert2Ms: 2_000 } }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    for (t.now = 0; t.now <= 11_000; t.now += 100) e.tick()
    expect(events.map((x) => x.type)).toEqual(['start', 'alert1', 'alert2', 'zero'])
    expect(e.getLog(null).map((x) => x.type)).toEqual(['start', 'end'])
    expect(e.publicList(null)).not.toHaveProperty('log')
    expect(e.publicList(null).logSize).toBe(2)
  })

  it('a startNext hand-over still reports zero for the first row', () => {
    const t = { now: 0 }
    const e = engine(t)
    const zero = vi.fn()
    e.on('event', (ev) => ev.type === 'zero' && zero(ev.rowId))
    const a = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 1_000, endAction: 'startNext' } }).id!
    e.dispatch(null, { type: 'addRow', rowType: 'countdown', afterId: a, fields: { durationMs: 5_000 } })
    e.dispatch(null, { type: 'start', rowId: a })
    for (t.now = 0; t.now <= 1_500; t.now += 100) e.tick()
    expect(zero).toHaveBeenCalledWith(a)
  })

  it('settings merge per key and generate an API key on first enable', () => {
    const e = engine({ now: 0 })
    e.dispatch(null, { type: 'setSettings', patch: { osc: { targets: [{ host: '10.0.0.5', port: 53000, enabled: true }] } } })
    e.dispatch(null, { type: 'setSettings', patch: { osc: { enabled: true } } })
    const s = e.getShow().settings
    expect(s.osc.enabled).toBe(true)
    expect(s.osc.targets).toHaveLength(1)
    expect(s.osc.events.start.address).toBe('/freecue/event/start')
    e.dispatch(null, { type: 'setSettings', patch: { api: { enabled: true } } })
    const k1 = e.getShow().settings.api.key
    expect(k1).toMatch(/^[a-f0-9]{32}$/)
    e.dispatch(null, { type: 'setSettings', patch: { api: { regenerate: true } } })
    expect(e.getShow().settings.api.key).not.toBe(k1)
    expect(e.getShow().settings.api).not.toHaveProperty('regenerate')
  })

  it('activeList follows settings and falls back when removed', () => {
    const e = engine({ now: 0 })
    const b = e.dispatch(null, { type: 'addList', name: 'B' }).id!
    e.dispatch(null, { type: 'setSettings', patch: { activeListId: b } })
    expect(e.activeList().id).toBe(b)
    expect(e.publicSettings().activeListId).toBe(b)
    e.dispatch(null, { type: 'removeList', listId: b })
    expect(e.activeList().id).toBe(e.getShow().lists[0].id)
  })
})

describe('report', () => {
  it('compares planned and actual, minus pauses', () => {
    const log = [
      { t: 0, type: 'start' as const, rowId: 'a', cue: 'A', name: 'a', plannedStartMs: 0, plannedDurationMs: 10_000 },
      { t: 4_000, type: 'pause' as const, rowId: 'a', cue: 'A', name: 'a' },
      { t: 6_000, type: 'resume' as const, rowId: 'a', cue: 'A', name: 'a' },
      { t: 14_000, type: 'stop' as const, rowId: 'a', cue: 'A', name: 'a' },
      { t: 14_000, type: 'start' as const, rowId: 'b', cue: 'B', name: 'b', plannedStartMs: 10_000, plannedDurationMs: 5_000 },
    ]
    const rep = buildReport(log, 17_000)
    expect(rep.rows).toHaveLength(2)
    expect(rep.rows[0]).toMatchObject({ actualDuration: 12_000, overUnder: 2_000, startDelta: 0, running: false })
    expect(rep.rows[1]).toMatchObject({ actualDuration: 3_000, running: true, startDelta: 4_000 })
    expect(rep.totalActual).toBe(15_000)
  })
})

describe('final review regressions', () => {
  function engine(t: { now: number }) {
    return new Engine({ initial: newShow(), now: () => t.now, offsetMin: () => 0 })
  }

  it('out-of-range commands from any caller are rejected before they reach the show', () => {
    const e = engine({ now: 0 })
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown' }).id!
    expect(e.dispatch(null, { type: 'updateRow', id, patch: { durationMs: 360_000_000 } }).error).toBe('invalid command')
    expect(e.dispatch(null, { type: 'adjust', ms: -Infinity } as never).error).toBe('invalid command')
    expect(e.getList(e.activeList().id)!.rows[0].durationMs).toBe(600_000)
  })

  it('pause/resume inside an alert zone, or a speed change, does not repeat the alert', () => {
    const t = { now: 0 }
    const e = engine(t)
    const events: string[] = []
    e.on('event', (ev) => events.push(ev.type))
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 10_000, alert1Ms: 5_000, endAction: 'overtime' } }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    for (t.now = 0; t.now <= 6_000; t.now += 100) e.tick()
    e.dispatch(null, { type: 'pause' })
    for (; t.now <= 7_000; t.now += 100) e.tick()
    e.dispatch(null, { type: 'resume' })
    e.dispatch(null, { type: 'adjustSpeed', delta: 5 })
    for (; t.now <= 13_000; t.now += 100) e.tick()
    e.dispatch(null, { type: 'adjustSpeed', delta: 5 })
    for (; t.now <= 14_000; t.now += 100) e.tick()
    expect(events.filter((x) => x === 'alert1')).toHaveLength(1)
    expect(events.filter((x) => x === 'zero')).toHaveLength(1)
    expect(events.filter((x) => x === 'overtime')).toHaveLength(1)
  })

  it('+1 min that lifts a timer back above its alert re-arms the alert', () => {
    const t = { now: 0 }
    const e = engine(t)
    const events: string[] = []
    e.on('event', (ev) => events.push(ev.type))
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 10_000, alert1Ms: 5_000 } }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    for (t.now = 0; t.now <= 6_000; t.now += 100) e.tick()
    e.dispatch(null, { type: 'adjust', ms: 60_000 })
    for (; t.now <= 66_000; t.now += 100) e.tick()
    expect(events.filter((x) => x === 'alert1')).toHaveLength(2)
  })

  it('stop events carry the time that was left', () => {
    const t = { now: 0 }
    const e = engine(t)
    const stops: (number | null)[] = []
    e.on('event', (ev) => ev.type === 'stop' && stops.push(ev.remainingMs))
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 60_000 } }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    t.now = 20_000
    e.dispatch(null, { type: 'stop' })
    expect(stops).toEqual([40_000])
  })

  it('the report keeps an overtime row open until it is stopped', () => {
    const t = { now: 0 }
    const e = engine(t)
    const id = e.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { durationMs: 10_000, endAction: 'overtime' } }).id!
    e.dispatch(null, { type: 'start', rowId: id })
    for (t.now = 0; t.now <= 14_000; t.now += 100) e.tick()
    e.dispatch(null, { type: 'stop' })
    const rep = buildReport(e.getLog(null), t.now)
    expect(rep.rows).toHaveLength(1)
    expect(rep.rows[0].overUnder).toBeGreaterThanOrEqual(4_000)
  })
})

import { describe, expect, it } from 'vitest'
import { decodePacket, encodeMessage } from '../../src/integrations/osc/codec'
import { oscToCommands } from '../../src/integrations/osc/map'
import { oscOutPackets } from '../../src/integrations/osc/out'
import { createFramer, tcpToAction } from '../../src/integrations/tcp/map'
import { compactState } from '../../src/integrations/state'
import { defaultSettings, newList } from '../../src/shared/defaults'
import type { ListState, Row } from '../../src/shared/types'

const r = (id: string, p: Partial<Row> = {}): Row => ({
  id, cue: id.toUpperCase(), name: id, type: 'countdown', durationMs: 60_000, endTime: null,
  alert1Ms: 30_000, alert2Ms: null, endAction: 'hold', notes: '', speed: 100, forceStart: false, startTime: null, autoMessage: '', autoMessagePct: null, ...p,
})
const list = (p: Partial<ListState> = {}): ListState => ({ ...newList('Main'), rows: [r('a'), r('b')], nextRowId: 'a', ...p })
const running = { rowId: 'a', startedAt: 0, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0 }

describe('OSC codec', () => {
  it('round-trips every argument type', () => {
    const buf = encodeMessage('/freecue/test', [
      { type: 'i', value: -42 },
      { type: 'f', value: 1.5 },
      { type: 's', value: 'héllo' },
      { type: 'b', value: Buffer.from([1, 2, 3]) },
      { type: 'T' },
      { type: 'F' },
      { type: 'N' },
    ])
    expect(buf.length % 4).toBe(0)
    const [m] = decodePacket(buf)
    expect(m.address).toBe('/freecue/test')
    expect(m.args).toEqual([
      { type: 'i', value: -42 },
      { type: 'f', value: 1.5 },
      { type: 's', value: 'héllo' },
      { type: 'b', value: Buffer.from([1, 2, 3]) },
      { type: 'T' },
      { type: 'F' },
      { type: 'N' },
    ])
  })

  it('flattens bundles', () => {
    const a = encodeMessage('/a')
    const b = encodeMessage('/b', [{ type: 'i', value: 1 }])
    const size = (x: Buffer) => {
      const s = Buffer.alloc(4)
      s.writeInt32BE(x.length)
      return s
    }
    const bundle = Buffer.concat([Buffer.from('#bundle\0'), Buffer.alloc(8), size(a), a, size(b), b])
    expect(decodePacket(bundle).map((m) => m.address)).toEqual(['/a', '/b'])
  })

  it('never throws on garbage', () => {
    for (const junk of [Buffer.alloc(0), Buffer.from('nope'), Buffer.from('/a\0\0,i\0\0'), Buffer.from('#bundle\0\0\0\0\0\0\0\0\0\xff\xff\xff\xff', 'latin1')]) {
      expect(() => decodePacket(junk)).not.toThrow()
    }
    expect(decodePacket(Buffer.from('/a\0\0,i\0\0'))).toEqual([])
  })
})

describe('OSC mapping', () => {
  const l = list()
  const map = (address: string, args: Parameters<typeof encodeMessage>[1] = [], target = l) =>
    oscToCommands(decodePacket(encodeMessage(address, args))[0], () => target)

  it('CueTimer addresses', () => {
    expect(map('/global/fire')?.cmds).toEqual([{ type: 'start' }])
    expect(map('/global/cue')?.cmds).toEqual([{ type: 'stop' }])
    expect(map('/global/pause')?.cmds).toEqual([{ type: 'pause' }])
    expect(map('/global/pause', [], list({ run: { ...running, pausedAt: 5 } }))?.cmds).toEqual([{ type: 'resume' }])
    expect(map('/global/restart')?.cmds).toEqual([{ type: 'restart' }])
    expect(map('/timer/fire', [{ type: 's', value: 'B' }])?.cmds).toEqual([{ type: 'start', rowId: 'b' }])
    expect(map('/timer/cue', [{ type: 's', value: 'b' }])?.cmds).toEqual([{ type: 'setNext', rowId: 'b' }])
    expect(map('/timer/fire', [{ type: 's', value: 'nope' }])).toBeNull()
  })

  it('FreeCue addresses with coercion', () => {
    expect(map('/freecue/adjust', [{ type: 'f', value: 0.5 }])?.cmds).toEqual([{ type: 'adjust', ms: 30_000 }])
    expect(map('/freecue/adjust', [{ type: 'i', value: -2 }])?.cmds).toEqual([{ type: 'adjust', ms: -120_000 }])
    expect(map('/freecue/speed', [{ type: 'f', value: 5 }])?.cmds).toEqual([{ type: 'adjustSpeed', delta: 5 }])
    expect(map('/freecue/hide', [{ type: 'i', value: 0 }])?.cmds).toEqual([])
    expect(map('/freecue/hide', [{ type: 'i', value: 1 }])?.cmds).toEqual([{ type: 'toggleHidden' }])
    expect(map('/freecue/message', [{ type: 's', value: 'x'.repeat(700) }])?.cmds[0]).toMatchObject({ type: 'showMessageText', text: 'x'.repeat(500) })
    expect(map('/freecue/next', [{ type: 'i', value: -1 }])?.cmds).toEqual([{ type: 'moveNext', dir: -1 }])
    expect(map('/unknown/thing')).toBeNull()
  })

  it('targets a list by id', () => {
    const m = oscToCommands(decodePacket(encodeMessage('/freecue/list/L2/start'))[0], (id) => (id === 'L2' ? l : undefined))
    expect(m).toEqual({ listId: 'L2', cmds: [{ type: 'start' }] })
    expect(oscToCommands(decodePacket(encodeMessage('/freecue/list/missing/start'))[0], () => undefined)).toBeNull()
  })
})

describe('OSC out', () => {
  it('sends enabled events to enabled targets', () => {
    const s = { ...defaultSettings().osc, enabled: true, targets: [{ host: '10.0.0.9', port: 53000, enabled: true }, { host: 'x', port: 1, enabled: false }] }
    const ev = { listId: 'L', type: 'alert1' as const, t: 0, rowId: 'a', cue: 'A', name: 'Keynote', remainingMs: 29_500 }
    const packets = oscOutPackets(ev, 'Main', s)
    expect(packets).toHaveLength(1)
    const [m] = decodePacket(packets[0].data)
    expect(m.address).toBe('/freecue/event/alert1')
    expect(m.args).toEqual([{ type: 's', value: 'Main' }, { type: 's', value: 'A' }, { type: 's', value: 'Keynote' }, { type: 'i', value: 30 }])
    expect(oscOutPackets(ev, 'Main', { ...s, events: { ...s.events, alert1: { enabled: false, address: '/x' } } })).toEqual([])
    expect(oscOutPackets(ev, 'Main', { ...s, enabled: false })).toEqual([])
  })
})

describe('TCP framing and mapping', () => {
  it('splits commands across and within chunks', () => {
    const got: [string, string | null][] = []
    const f = createFramer((n, a) => got.push([n, a]))
    f.push('FireN')
    f.push('ext$SetDuration#00:10:00$Pau')
    f.push('se$\r\n')
    expect(got).toEqual([['FireNext', null], ['SetDuration', '00:10:00'], ['Pause', null]])
  })

  it('closes on an overlong line', () => {
    const f = createFramer(() => {})
    expect(f.push('x'.repeat(5000))).toBe(false)
  })

  it('maps CueTimer commands', () => {
    const l = list({ run: running })
    const lists = [{ id: l.id }, { id: 'other' }]
    expect(tcpToAction('FireNext', null, l, lists)).toEqual({ kind: 'cmd', cmds: [{ type: 'start' }] })
    expect(tcpToAction('cuecurrent', null, l, lists)).toEqual({ kind: 'cmd', cmds: [{ type: 'stop' }, { type: 'setNext', rowId: 'a' }] })
    expect(tcpToAction('AddXMinutes', '2', l, lists)).toEqual({ kind: 'cmd', cmds: [{ type: 'adjust', ms: 120_000 }] })
    expect(tcpToAction('SetDuration', '00:05:00', l, lists)).toEqual({ kind: 'cmd', cmds: [{ type: 'updateRow', id: 'a', patch: { durationMs: 300_000 } }] })
    expect(tcpToAction('FireTimerWithID', 'B', l, lists)).toEqual({ kind: 'cmd', cmds: [{ type: 'start', rowId: 'b' }] })
    expect(tcpToAction('select_list', 'other', l, lists)).toEqual({ kind: 'list', listId: 'other' })
    expect(tcpToAction('ActivateNextList', null, l, lists)).toEqual({ kind: 'list', listId: 'other' })
    expect(tcpToAction('NDI', null, l, lists)).toEqual({ kind: 'output', output: 'ndi' })
    expect(tcpToAction('Bogus', null, l, lists)).toEqual({ kind: 'unknown' })
  })
})

describe('compact state', () => {
  it('idle shows the cued row duration', () => {
    const s = compactState(list(), 0)
    expect(s).toMatchObject({ row: null, state: 'idle', display: '1:00', next: { cue: 'A' } })
  })
  it('running in alert 1', () => {
    const s = compactState(list({ run: running, nextRowId: 'b' }), 40_000)
    expect(s).toMatchObject({ row: { cue: 'A' }, state: 'alert1', phase: 'running', display: '0:20', remainingMs: 20_000, speed: 100 })
  })
  it('reports the automatic message once the countdown reaches its percent', () => {
    const l = list({ run: running, nextRowId: 'b' })
    l.rows = l.rows.map((x, i) => (i === 0 ? { ...x, autoMessage: 'Wrap up', autoMessagePct: 50 } : x))
    expect(compactState(l, 0).autoMessage).toBeNull()
    expect(compactState(l, l.rows[0]!.durationMs / 2).autoMessage).toBe('Wrap up')
  })
})

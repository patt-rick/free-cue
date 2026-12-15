import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { validateManifest } from '@companion-module/base/manifest'
import { FreecueFeed, estimateOffset } from '../src/feed.js'
import { presetDefinitions } from '../src/presets.js'
import { ACTIONS } from '../src/actions.js'
import { FEEDBACKS } from '../src/feedbacks.js'
import * as fx from './fixtures.js'

/** Minimal stand-in for a socket.io-client socket; `handlers` answer acked emits. */
class FakeSocket extends EventEmitter {
  constructor(handlers) {
    super()
    this.handlers = handlers
    this.sent = []
    this.connected = true
    this.reconnects = 0
  }
  timeout() {
    return { emitWithAck: async (ev, payload) => {
      this.sent.push({ ev, payload })
      return this.handlers[ev]?.(payload)
    } }
  }
  disconnect() {}
  connect() {
    this.reconnects++
  }
}

const flush = () => new Promise((r) => setImmediate(r))

function setup(handlers) {
  let socket
  let opts
  const feed = new FreecueFeed({
    url: 'http://127.0.0.1:4410',
    io: (url, o) => {
      opts = { url, ...o }
      socket = new FakeSocket(handlers)
      return socket
    },
    now: () => fx.NOW,
  })
  feed.start()
  return { feed, socket, opts: () => opts }
}

const L2 = () => fx.list({ id: 'L2', name: 'Second' })

test('connects with websocket only, says hello as a display, then follows the active list', async () => {
  const { feed, socket, opts } = setup({
    hello: () => ({ ok: true, list: fx.idle(), lists: [], settings: { activeListId: 'L2', outputs: {} }, serverNow: fx.NOW + 500 }),
    subscribe: ({ listId }) => ({ ok: true, list: listId === 'L2' ? L2() : fx.idle() }),
    clock: () => ({ server: fx.NOW + 1000 }),
  })
  assert.deepEqual(opts().transports, ['websocket'])
  socket.emit('connect')
  await flush()
  await flush()
  assert.deepEqual(socket.sent[0], { ev: 'hello', payload: { role: 'display', listId: null } })
  assert.ok(socket.sent.some((s) => s.ev === 'subscribe' && s.payload.listId === 'L2'))
  assert.equal(feed.list.id, 'L2')
  assert.equal(feed.offset, 1000, 'clock sync replaces the hello estimate')
  assert.equal(feed.serverNow(), fx.NOW + 1000)
  feed.stop()
})

test('a settings event with a new activeListId re-subscribes; list:state for other lists is ignored', async () => {
  const { feed, socket } = setup({
    hello: () => ({ ok: true, list: fx.idle(), settings: { activeListId: 'L1', outputs: {} }, serverNow: fx.NOW }),
    subscribe: () => ({ ok: true, list: L2() }),
    clock: () => ({ server: fx.NOW }),
  })
  socket.emit('connect')
  await flush()
  assert.equal(socket.sent.filter((s) => s.ev === 'subscribe').length, 0, 'already on the active list')

  socket.emit('list:state', { ...L2(), name: 'stray' })
  assert.equal(feed.list.id, 'L1')

  socket.emit('settings', { activeListId: 'L2', outputs: {} })
  await flush()
  assert.equal(socket.sent.filter((s) => s.ev === 'subscribe').length, 1)
  assert.equal(feed.list.id, 'L2')

  socket.emit('list:state', { ...L2(), name: 'Renamed' })
  assert.equal(feed.list.name, 'Renamed')

  socket.emit('settings', { activeListId: 'L2', outputs: {} })
  await flush()
  assert.equal(socket.sent.filter((s) => s.ev === 'subscribe').length, 1, 'no re-subscribe for the same list')
  feed.stop()
})

test('connection events are reported', async () => {
  const { feed, socket } = setup({ hello: () => ({ ok: false, error: 'bad hello' }) })
  const seen = []
  feed.on('connection', (c) => seen.push(c.state))
  socket.emit('connect')
  await flush()
  socket.emit('disconnect', 'transport close')
  socket.emit('connect_error', new Error('ECONNREFUSED'))
  assert.deepEqual(seen, ['error', 'disconnected', 'error'])
  feed.stop()
})

test('estimateOffset picks the shortest round trip', () => {
  assert.equal(
    estimateOffset([
      { t0: 0, t1: 100, server: 1000 },
      { t0: 200, t1: 210, server: 1300 },
    ]),
    1300 - 205,
  )
  assert.equal(estimateOffset([]), null)
})

test('manifest passes module-base validation', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../companion/manifest.json', import.meta.url), 'utf8'))
  assert.doesNotThrow(() => validateManifest(manifest, false))
  assert.ok(fs.existsSync(new URL('../companion/HELP.md', import.meta.url)))
})

test('presets reference real actions and feedbacks, and the display preset shows the timer', () => {
  const { structure, presets } = presetDefinitions()
  for (const section of structure) for (const id of section.definitions) assert.ok(presets[id], id)
  for (const p of Object.values(presets)) {
    for (const step of p.steps) for (const a of step.down) assert.ok(ACTIONS[a.actionId], a.actionId)
    for (const f of p.feedbacks) assert.ok(FEEDBACKS[f.feedbackId], f.feedbackId)
  }
  assert.equal(presets.timer_display.style.text, '$(freecue:display)')
  const colours = presets.timer_display.feedbacks.map((f) => [f.options.state, f.style.bgcolor])
  assert.deepEqual(colours, [
    ['alert1', 0xff8c00],
    ['alert2', 0xe8240c],
    ['overtime', 0xe8240c],
  ])
})

test('hello answered with a non-active list publishes nothing until the active list arrives', async () => {
  let release
  const gate = new Promise((r) => (release = r))
  const { feed, socket } = setup({
    hello: () => ({ ok: true, list: fx.idle(), settings: { activeListId: 'L2', outputs: {} }, serverNow: fx.NOW }),
    subscribe: async () => {
      await gate
      return { ok: true, list: L2() }
    },
    clock: () => ({ server: fx.NOW }),
  })
  socket.emit('connect')
  await flush()
  assert.equal(feed.list, null, 'L1 (the server default) is never shown')
  socket.emit('list:state', fx.idle())
  assert.equal(feed.list, null)
  release()
  await flush()
  await flush()
  assert.equal(feed.list.id, 'L2')
  feed.stop()
})

test('a hello rejected by a disconnect leaves reconnecting to socket.io', async () => {
  const { feed, socket } = setup({
    hello: () => {
      socket.connected = false
      throw new Error('socket has been disconnected')
    },
  })
  const seen = []
  feed.on('connection', (c) => seen.push(c.state))
  socket.emit('connect')
  await flush()
  assert.equal(socket.reconnects, 0)
  assert.deepEqual(seen, [])
  feed.stop()
})

test('a hello that times out while connected forces a reconnect', async () => {
  const { feed, socket } = setup({
    hello: () => {
      throw new Error('operation has timed out')
    },
  })
  socket.emit('connect')
  await flush()
  assert.equal(socket.reconnects, 1)
  feed.stop()
})

test('the active list changing twice while a subscribe is in flight ends on the latest', async () => {
  const pending = []
  const { feed, socket } = setup({
    hello: () => ({ ok: true, list: fx.idle(), settings: { activeListId: 'L1', outputs: {} }, serverNow: fx.NOW }),
    subscribe: ({ listId }) => new Promise((r) => pending.push(() => r({ ok: true, list: fx.list({ id: listId, name: listId }) }))),
    clock: () => ({ server: fx.NOW }),
  })
  socket.emit('connect')
  await flush()
  socket.emit('settings', { activeListId: 'L2', outputs: {} })
  socket.emit('settings', { activeListId: 'L3', outputs: {} })
  assert.equal(pending.length, 1, 'one subscribe in flight')
  pending.shift()()
  await flush()
  assert.equal(pending.length, 1, 'follow-up subscribe for L3')
  pending.shift()()
  await flush()
  assert.equal(feed.list.id, 'L3')
  feed.stop()
})

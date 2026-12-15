// Socket.IO state feed: connects as a `display` client, follows FreeCue's active list and keeps the
// server clock offset. Emits 'state' (list/settings changed), 'settings' and 'connection' ({ state, message }).
import { EventEmitter } from 'node:events'

const ACK_TIMEOUT_MS = 5000
const CLOCK_SAMPLES = 5
const CLOCK_RESYNC_MS = 60_000

/** Offset (server − local) from `clock` round trips, taking the sample with the shortest round trip. */
export function estimateOffset(samples) {
  let best = null
  for (const s of samples) {
    if (!s || !Number.isFinite(s.server)) continue
    const rtt = s.t1 - s.t0
    if (rtt < 0) continue
    if (!best || rtt < best.rtt) best = { rtt, offset: s.server - (s.t0 + s.t1) / 2 }
  }
  return best ? best.offset : null
}

export class FreecueFeed extends EventEmitter {
  /**
   * @param {{ url: string, io: Function, now?: () => number, log?: (level: string, msg: string) => void }} opts
   *   `io` is socket.io-client's `io` (injected so tests can pass a fake).
   */
  constructor(opts) {
    super()
    this.url = opts.url
    this.io = opts.io
    this.now = opts.now ?? Date.now
    this.log = opts.log ?? (() => {})
    this.socket = null
    this.list = null
    this.settings = null
    this.lists = []
    this.offset = 0
    this.subscribing = null
    this.clockTimer = null
    this.connected = false
  }

  /** Server epoch ms now. */
  serverNow() {
    return this.now() + this.offset
  }

  start() {
    this.stop()
    this.emit('connection', { state: 'connecting' })
    const socket = this.io(this.url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: ACK_TIMEOUT_MS,
    })
    this.socket = socket

    socket.on('connect', () => void this.hello())
    socket.on('disconnect', (reason) => {
      this.connected = false
      this.subscribing = null
      this.stopClock()
      this.emit('connection', { state: 'disconnected', message: String(reason ?? '') })
    })
    socket.on('connect_error', (err) => {
      this.emit('connection', { state: 'error', message: err?.message ?? String(err) })
    })
    socket.on('list:state', (list) => {
      if (!list || typeof list !== 'object') return
      if (list.id === this.list?.id || list.id === this.subscribing) this.setList(list)
    })
    socket.on('list:moved', (msg) => {
      if (msg?.list) this.setList(msg.list)
    })
    socket.on('settings', (settings) => {
      if (!settings || typeof settings !== 'object') return
      this.settings = settings
      this.emit('state')
      this.emit('settings', settings)
      this.followActive()
    })
    socket.on('show:lists', (lists) => {
      if (!Array.isArray(lists)) return
      this.lists = lists
      this.emit('state')
    })
  }

  stop() {
    this.stopClock()
    if (this.socket) {
      this.socket.removeAllListeners?.()
      this.socket.disconnect?.()
      this.socket = null
    }
    this.connected = false
    this.subscribing = null
  }

  setList(list) {
    // `subscribing` is cleared only by the subscribe ack, so no second subscribe starts while one is in flight.
    this.list = list
    this.emit('state')
  }

  async request(event, payload) {
    const socket = this.socket
    if (!socket) throw new Error('not connected')
    return socket.timeout(ACK_TIMEOUT_MS).emitWithAck(event, payload)
  }

  async hello() {
    const socket = this.socket
    let ack
    try {
      ack = await this.request('hello', { role: 'display', listId: this.list?.id ?? null })
    } catch (err) {
      if (socket !== this.socket) return
      // A disconnect rejects pending acks; socket.io-client then reconnects with its own backoff.
      if (socket.connected === false) return
      this.emit('connection', { state: 'error', message: `hello failed: ${err?.message ?? err}` })
      socket.disconnect?.()
      socket.connect?.()
      return
    }
    if (socket !== this.socket) return
    if (!ack?.ok) {
      this.emit('connection', { state: 'error', message: `FreeCue refused the connection (${ack?.error ?? 'unknown'})` })
      return
    }
    this.connected = true
    if (Number.isFinite(ack.serverNow)) this.offset = ack.serverNow - this.now()
    if (ack.settings) this.settings = ack.settings
    if (Array.isArray(ack.lists)) this.lists = ack.lists
    // The server answers hello with listId null using its first list, which need not be the active one:
    // publish it only when it is the active list, else follow the active list first (no wrong-list window).
    const active = ack.settings?.activeListId
    if (ack.list && (!active || ack.list.id === active)) this.setList(ack.list)
    else {
      if (this.list && active && this.list.id !== active) this.list = null
      this.emit('state')
    }
    this.emit('connection', { state: 'ok' })
    this.followActive()
    void this.syncClock()
    this.stopClock()
    this.clockTimer = setInterval(() => void this.syncClock(), CLOCK_RESYNC_MS)
    this.clockTimer.unref?.()
  }

  /** Subscribe to settings.activeListId when it differs from the list being followed. */
  followActive() {
    const target = this.settings?.activeListId
    // One subscribe at a time: acks for two in flight could land out of order. The ack handler calls
    // followActive() again, so a change made meanwhile is picked up then.
    if (!this.connected || !target || target === this.list?.id || this.subscribing) return
    this.subscribing = target
    const socket = this.socket
    this.request('subscribe', { listId: target })
      .then((ack) => {
        if (socket !== this.socket) return
        if (ack?.list) this.setList(ack.list)
        if (ack?.settings) this.settings = ack.settings
        if (this.subscribing === target) this.subscribing = null
        // The active list may have changed again while this request was in flight.
        this.followActive()
      })
      .catch((err) => {
        if (socket !== this.socket) return
        if (this.subscribing === target) this.subscribing = null
        this.log('warn', `subscribe to ${target} failed: ${err?.message ?? err}`)
      })
  }

  async syncClock() {
    const samples = []
    for (let i = 0; i < CLOCK_SAMPLES; i++) {
      const t0 = this.now()
      try {
        const res = await this.request('clock', { t0 })
        samples.push({ t0, server: res?.server, t1: this.now() })
      } catch {
        break
      }
    }
    const off = estimateOffset(samples)
    if (off != null) {
      this.offset = off
      this.emit('state')
    }
  }

  stopClock() {
    if (this.clockTimer) clearInterval(this.clockTimer)
    this.clockTimer = null
  }
}

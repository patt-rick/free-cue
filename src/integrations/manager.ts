import dgram from 'node:dgram'
import net from 'node:net'
import type { Engine } from '../engine/engine'
import type { IntegrationStatus } from '../shared/protocol'
import type { AppSettings, CueEvent } from '../shared/types'
import { decodePacket } from './osc/codec'
import { oscToCommands } from './osc/map'
import { oscOutPackets } from './osc/out'
import { compactState } from './state'
import { createFramer, tcpToAction, type OutputKind } from './tcp/map'

export interface ManagerDeps {
  engine: Engine
  onOutput: (kind: OutputKind, listId: string) => void
  log: (msg: string) => void
  warn: (msg: string) => void
}

const normIp = (ip: string | undefined) => (ip ?? '').replace(/^::ffff:/, '')
const MAX_TCP_CLIENTS = 16
const MAX_CMDS_PER_CHUNK = 64
const MAX_BUFFERED = 64 * 1024

interface TcpClient {
  sock: net.Socket
  subscribed: boolean
  schedule(): void
  close(): void
}
const allowed = (list: string[], ip: string | undefined) => list.length === 0 || list.includes(normIp(ip))

/** Starts and stops the OSC and TCP listeners as settings change; relays engine events to OSC out. */
export class IntegrationManager {
  private udpIn: dgram.Socket | null = null
  private udpOut: dgram.Socket | null = null
  private tcp: net.Server | null = null
  private tcpClients = new Set<TcpClient>()
  private oscKey = ''
  private tcpKey = ''
  private queue: Promise<void> = Promise.resolve()
  private status: IntegrationStatus = { osc: { running: false }, tcp: { running: false } }
  private settings: AppSettings
  private closed = false

  constructor(private readonly d: ManagerDeps) {
    this.settings = d.engine.getShow().settings
    d.engine.on('event', (ev) => this.onCueEvent(ev))
    d.engine.on('settingsFull', (s) => this.apply(s))
    // one engine listener fans state changes out to every TCP client
    const fanOut = (listId?: string) => {
      if (listId && listId !== d.engine.activeList().id) return
      for (const c of this.tcpClients) c.schedule()
    }
    d.engine.on('list', (l) => fanOut(l.id))
    d.engine.on('settings', () => fanOut())
  }

  getStatus(): IntegrationStatus {
    return this.status
  }

  /** Serialised: overlapping calls run one after another. */
  apply(s: AppSettings): Promise<void> {
    this.settings = s
    this.queue = this.queue.then(() => this.applyNow()).catch((err) => this.d.log(`integrations: ${(err as Error).message}`))
    return this.queue
  }

  private async applyNow(): Promise<void> {
    if (this.closed) return
    const s = this.settings
    const oscKey = s.osc.enabled ? JSON.stringify([s.osc.inPort, s.osc.bind]) : ''
    if (oscKey !== this.oscKey) {
      await this.stopOsc()
      this.oscKey = oscKey
      if (oscKey) await this.startOsc(s)
    }
    const tcpKey = s.tcp.enabled ? JSON.stringify([s.tcp.port, s.tcp.bind]) : ''
    if (tcpKey !== this.tcpKey) {
      await this.stopTcp()
      this.tcpKey = tcpKey
      if (tcpKey) await this.startTcp(s)
    }
    // a tightened allow-list applies to clients that are already connected
    for (const c of [...this.tcpClients]) if (!allowed(s.tcp.allowFrom, c.sock.remoteAddress)) c.close()
  }

  // ---------------- OSC ----------------

  private startOsc(s: AppSettings): Promise<void> {
    return new Promise((resolve) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: false })
      sock.on('message', (buf, rinfo) => {
        if (!allowed(this.settings.osc.allowFrom, rinfo.address)) return
        for (const msg of decodePacket(buf)) {
          const mapped = oscToCommands(msg, (id) => (id ? this.d.engine.getList(id) : this.d.engine.activeList()))
          if (!mapped) continue
          for (const cmd of mapped.cmds) {
            const res = this.d.engine.dispatch(mapped.listId ?? this.d.engine.activeList().id, cmd)
            if (!res.ok) this.d.log(`osc ${msg.address}: ${res.error}`)
          }
        }
      })
      sock.once('error', (err) => {
        this.status = { ...this.status, osc: { running: false, error: err.message } }
        this.d.warn(`OSC could not listen on UDP ${s.osc.inPort}: ${err.message}`)
        sock.close()
        this.udpIn = null
        resolve()
      })
      sock.bind(s.osc.inPort, s.osc.bind || '0.0.0.0', () => {
        this.udpIn = sock
        sock.removeAllListeners('error')
        sock.on('error', (err) => {
          // a socket that dies later is reported, and comes back on the next settings change
          this.d.warn(`OSC stopped: ${err.message}`)
          this.status = { ...this.status, osc: { running: false, error: err.message } }
          this.oscKey = ''
          if (this.udpIn === sock) this.udpIn = null
          try {
            sock.close()
          } catch {
            /* already closed */
          }
        })
        this.status = { ...this.status, osc: { running: true } }
        this.d.log(`OSC listening on ${s.osc.bind}:${s.osc.inPort}`)
        resolve()
      })
    })
  }

  private stopOsc(): Promise<void> {
    const sock = this.udpIn
    this.udpIn = null
    this.status = { ...this.status, osc: { running: false } }
    if (!sock) return Promise.resolve()
    return new Promise((resolve) => sock.close(() => resolve()))
  }

  private onCueEvent(ev: CueEvent): void {
    const s = this.settings.osc
    if (!s.enabled || !s.targets.some((t) => t.enabled)) return
    const list = this.d.engine.getList(ev.listId)
    if (!list) return
    const packets = oscOutPackets(ev, list.name, s)
    if (!packets.length) return
    if (!this.udpOut) {
      this.udpOut = dgram.createSocket('udp4')
      this.udpOut.on('error', (err) => this.d.log(`osc out: ${err.message}`))
    }
    for (const p of packets) this.udpOut.send(p.data, p.port, p.host, (err) => err && this.d.log(`osc out ${p.host}:${p.port}: ${err.message}`))
  }

  // ---------------- TCP ----------------

  private startTcp(s: AppSettings): Promise<void> {
    return new Promise((resolve) => {
      const server = net.createServer((sock) => this.onTcpClient(sock))
      server.once('error', (err) => {
        this.status = { ...this.status, tcp: { running: false, error: err.message } }
        this.d.warn(`TCP control could not listen on port ${s.tcp.port}: ${err.message}`)
        this.tcp = null
        resolve()
      })
      server.listen(s.tcp.port, s.tcp.bind || '0.0.0.0', () => {
        this.tcp = server
        this.status = { ...this.status, tcp: { running: true } }
        this.d.log(`TCP control listening on ${s.tcp.bind}:${s.tcp.port}`)
        resolve()
      })
    })
  }

  private stopTcp(): Promise<void> {
    const server = this.tcp
    this.tcp = null
    this.status = { ...this.status, tcp: { running: false } }
    for (const c of [...this.tcpClients]) c.close()
    this.tcpClients.clear()
    if (!server) return Promise.resolve()
    return new Promise((resolve) => server.close(() => resolve()))
  }

  private onTcpClient(sock: net.Socket): void {
    if (!allowed(this.settings.tcp.allowFrom, sock.remoteAddress) || this.tcpClients.size >= MAX_TCP_CLIENTS) {
      sock.destroy()
      return
    }
    sock.setEncoding('latin1')
    sock.setNoDelay(true)
    const engine = this.d.engine
    let lastSent = 0
    let pending: NodeJS.Timeout | null = null

    const send = (obj: unknown) => {
      // a client that stops reading is not allowed to grow our memory
      if (sock.destroyed || sock.writableLength > MAX_BUFFERED) return
      sock.write(JSON.stringify(obj) + '\n')
    }
    const pushState = () => {
      pending = null
      lastSent = Date.now()
      send(compactState(engine.activeList(), Date.now()))
    }
    const client: TcpClient = {
      sock,
      subscribed: this.settings.tcp.pushState,
      schedule: () => {
        if (!client.subscribed || pending) return
        pending = setTimeout(pushState, Math.max(0, 200 - (Date.now() - lastSent)))
      },
      close: () => sock.destroy(),
    }
    this.tcpClients.add(client)
    const heartbeat = setInterval(() => client.subscribed && pushState(), 1000)

    let budget = 0
    const framer = createFramer((name, arg) => {
      if (++budget > MAX_CMDS_PER_CHUNK) return
      const list = engine.activeList()
      const action = tcpToAction(name, arg, list, engine.lists())
      switch (action.kind) {
        case 'cmd':
          for (const cmd of action.cmds) {
            const res = engine.dispatch(list.id, cmd)
            if (!res.ok) send({ error: res.error, command: name })
          }
          break
        case 'list':
          engine.dispatch(null, { type: 'setSettings', patch: { activeListId: action.listId } })
          break
        case 'output':
          this.d.onOutput(action.output, list.id)
          break
        case 'subscribe':
          client.subscribed = action.on
          if (client.subscribed) pushState()
          break
        default:
          send({ error: 'unknown command', command: name })
      }
    })

    sock.on('data', (chunk: string) => {
      budget = 0
      if (!framer.push(chunk)) sock.destroy()
      if (budget > MAX_CMDS_PER_CHUNK) send({ error: 'too many commands at once; the rest were ignored' })
    })
    sock.on('close', () => {
      clearInterval(heartbeat)
      if (pending) clearTimeout(pending)
      this.tcpClients.delete(client)
    })
    sock.on('error', () => sock.destroy())
    if (client.subscribed) pushState()
  }

  async close(): Promise<void> {
    this.closed = true
    await this.queue
    await this.stopOsc()
    await this.stopTcp()
    this.udpOut?.close()
    this.udpOut = null
  }
}

import fs from 'node:fs'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import { Server as IOServer, type Socket } from 'socket.io'
import type { Engine } from '../engine/engine'
import { CmdEnvelopeSchema, HelloSchema, type CmdResult, type HelloAck } from '../shared/protocol'
import { ASSET_NAME, MAX_ASSET_BYTES, MIME, saveAsset } from './assets'
import os from 'node:os'
import { PinGuard, hostAllowed, isLoopback, originAllowed, safeEqual } from './auth'
import { lanAddresses } from './share'
import { registerApi } from './api'
import type { OutputKind } from '../integrations/tcp/map'
import { buildReport } from '../engine/report'

export interface ServerOptions {
  engine: Engine
  port: number
  /** built web app; when missing, only the API and sockets are served */
  webRoot: string | null
  assetsDir: string
  /** launch token: grants desktop (full) rights */
  token: string
  host?: string
  /** how many consecutive ports to try */
  portTries?: number
  pinGuard?: PinGuard
  log?: (msg: string) => void
  version?: string
  /** opens/closes an output window (desktop app only) */
  onOutput?: (kind: OutputKind, listId: string) => void
}

export interface RunningServer {
  port: number
  app: FastifyInstance
  io: IOServer
  close(): Promise<void>
}

interface SocketData {
  role: 'control' | 'display' | 'presenter'
  desktop: boolean
  listId: string
}

const room = (id: string) => `list:${id}`

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const { engine, token } = opts
  const log = opts.log ?? (() => {})
  const guard = opts.pinGuard ?? new PinGuard()
  const app = Fastify({ bodyLimit: MAX_ASSET_BYTES + 1024 * 1024 })
  let port = opts.port

  app.addContentTypeParser(['image/png', 'image/jpeg', 'image/webp', 'application/octet-stream'], { parseAs: 'buffer' }, (_req, body, done) =>
    done(null, body),
  )

  const knownHosts = () => {
    const h = os.hostname().toLowerCase()
    return [...lanAddresses(), h, `${h}.local`, `${h}.lan`]
  }
  const requestAllowed = (origin: string | undefined, host: string | undefined) =>
    hostAllowed(host, knownHosts) && originAllowed(origin, host)

  // Cross-site and DNS-rebinding protection for every HTTP route (sockets are checked in allowRequest).
  app.addHook('onRequest', async (req, reply) => {
    if (!requestAllowed(req.headers.origin, req.headers.host)) return reply.code(403).send({ error: 'origin' })
  })

  const isAuthorisedControl = (ip: string | undefined, hdrToken?: string, pin?: string): boolean => {
    if (hdrToken && safeEqual(hdrToken, token)) return true
    const expected = engine.getShow().settings.controlPin
    if (!expected) return false // without a PIN, only the desktop may upload
    return guard.check(ip ?? '?', pin, expected) === 'ok'
  }

  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/share', async () => ({ ips: lanAddresses(), port }))

  app.post('/api/assets', async (req, reply) => {
    const ok = isAuthorisedControl(req.ip, req.headers['x-freecue-token'] as string | undefined, req.headers['x-freecue-pin'] as string | undefined)
    if (!ok) return reply.code(403).send({ error: 'forbidden' })
    if (!Buffer.isBuffer(req.body)) return reply.code(400).send({ error: 'expected image bytes' })
    const res = saveAsset(opts.assetsDir, req.body)
    if ('error' in res) return reply.code(400).send(res)
    return res
  })

  app.get<{ Params: { file: string } }>('/media/:file', async (req, reply) => {
    const name = req.params.file
    if (!ASSET_NAME.test(name)) return reply.code(404).send()
    const file = path.join(opts.assetsDir, name)
    if (!fs.existsSync(file)) return reply.code(404).send()
    reply
      .header('Content-Type', MIME[name.split('.').pop()!])
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'public, max-age=31536000, immutable')
    return reply.send(fs.createReadStream(file))
  })

  registerApi(app, { engine, version: opts.version ?? '0.0.0', onOutput: opts.onOutput })

  if (opts.webRoot && fs.existsSync(opts.webRoot)) {
    await app.register(fastifyStatic, { root: opts.webRoot, index: ['index.html'] })
    app.setNotFoundHandler((_req, reply) => reply.sendFile('index.html'))
  }

  const io = new IOServer(app.server, {
    serveClient: false,
    allowRequest: (req, cb) => cb(null, requestAllowed(req.headers.origin, req.headers.host)),
  })

  const ackHello = (socket: Socket, listId: string): HelloAck => {
    const d = socket.data as SocketData
    return {
      ok: true,
      role: d.role,
      desktop: d.desktop,
      list: engine.publicList(listId),
      lists: engine.lists(),
      settings: engine.publicSettings(),
      serverNow: Date.now(),
      desktopSettings: d.desktop ? engine.desktopSettings() : undefined,
    }
  }

  io.on('connection', (socket) => {
    const ip = socket.handshake.address
    let authed = false

    socket.on('hello', (raw: unknown, ack?: (a: HelloAck) => void) => {
      const reply = typeof ack === 'function' ? ack : () => {}
      const parsed = HelloSchema.safeParse(raw)
      if (!parsed.success) return reply({ ok: false, error: 'bad hello' })
      const h = parsed.data
      const desktop = !!h.token && safeEqual(h.token, token)
      if (h.role !== 'display' && !desktop) {
        const expected = engine.getShow().settings.controlPin
        if (expected) {
          const res = guard.check(ip, h.pin, expected)
          if (res !== 'ok') return reply({ ok: false, error: res === 'locked' ? 'locked' : 'pin' })
        }
      }
      const list = engine.resolveList(h.listId)
      const prev = (socket.data as Partial<SocketData>).listId
      if (prev) socket.leave(room(prev))
      socket.data = { role: h.role, desktop, listId: list.id } satisfies SocketData
      authed = true
      socket.join(room(list.id))
      reply(ackHello(socket, list.id))
    })

    socket.on('subscribe', (raw: unknown, ack?: (a: HelloAck) => void) => {
      if (!authed || typeof raw !== 'object' || raw == null) return
      const list = engine.resolveList((raw as { listId?: string }).listId)
      const d = socket.data as SocketData
      socket.leave(room(d.listId))
      d.listId = list.id
      socket.join(room(list.id))
      if (typeof ack === 'function') ack(ackHello(socket, list.id))
    })

    socket.on('cmd', (raw: unknown, ack?: (r: CmdResult) => void) => {
      const reply = typeof ack === 'function' ? ack : () => {}
      if (!authed) return reply({ ok: false, error: 'hello first' })
      const d = socket.data as SocketData
      if (d.role === 'display') return reply({ ok: false, error: 'forbidden' })
      const parsed = CmdEnvelopeSchema.safeParse(raw)
      if (!parsed.success) return reply({ ok: false, error: 'invalid command' })
      const { cmd, listId } = parsed.data
      if ((cmd.type === 'setSettings' || cmd.type === 'toggleOutput') && !d.desktop) return reply({ ok: false, error: 'forbidden' })
      if (cmd.type === 'toggleOutput') {
        if (!opts.onOutput) return reply({ ok: false, error: 'outputs unavailable' })
        opts.onOutput(cmd.kind, listId ?? d.listId)
        return reply({ ok: true })
      }
      const res = engine.dispatch(listId ?? d.listId, cmd)
      reply(res)
      if (res.ok && cmd.type === 'setSettings' && cmd.patch.controlPin !== undefined) kickRemoteControls()
    })

    socket.on('log:get', (raw: unknown, ack?: (r: unknown) => void) => {
      if (typeof ack !== 'function') return
      const d = socket.data as Partial<SocketData>
      if (!authed || d.role !== 'control') return ack({ ok: false, error: 'forbidden' })
      const l = engine.resolveList((raw as { listId?: string })?.listId ?? d.listId)
      ack({ ok: true, log: l.log, report: buildReport(l.log, Date.now()) })
    })

    socket.on('clock', (raw: unknown, ack?: (r: { t0: unknown; server: number }) => void) => {
      if (typeof ack === 'function') ack({ t0: (raw as { t0?: unknown })?.t0, server: Date.now() })
    })
  })

  function kickRemoteControls(): void {
    for (const s of io.sockets.sockets.values()) {
      const d = s.data as Partial<SocketData>
      if (d.role && d.role !== 'display' && !d.desktop) {
        s.emit('auth:reset')
        s.disconnect(true)
      }
    }
  }

  engine.on('list', (list) => io.to(room(list.id)).emit('list:state', list))
  engine.on('lists', (lists) => io.emit('show:lists', lists))
  engine.on('settings', (s) => io.emit('settings', s))
  engine.on('settingsFull', () => {
    for (const s of io.sockets.sockets.values()) {
      if ((s.data as Partial<SocketData>).desktop) s.emit('desktop:settings', engine.desktopSettings())
    }
  })
  engine.on('event', (ev) => io.to(room(ev.listId)).emit('list:event', ev))
  engine.on('listRemoved', ({ removedId, fallbackId }) => {
    for (const s of io.sockets.sockets.values()) {
      const d = s.data as Partial<SocketData>
      if (d.listId === removedId) {
        s.leave(room(removedId))
        d.listId = fallbackId
        s.join(room(fallbackId))
        s.emit('list:moved', { listId: fallbackId, list: engine.publicList(fallbackId) })
      }
    }
  })

  // Listen, trying consecutive ports.
  const host = opts.host ?? '0.0.0.0'
  const tries = opts.portTries ?? 10
  for (let i = 0; ; i++) {
    try {
      await app.listen({ port: opts.port + i, host })
      port = (app.server.address() as { port: number }).port
      break
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || i >= tries - 1) throw err
      log(`port ${opts.port + i} in use, trying ${opts.port + i + 1}`)
    }
  }

  const running: RunningServer = {
    port,
    app,
    io,
    async close() {
      io.close()
      await app.close()
    },
  }
  return running
}

export { isLoopback }

import dgram from 'node:dgram'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { io as connect, type Socket } from 'socket.io-client'
import { Engine } from '../../src/engine/engine'
import { IntegrationManager } from '../../src/integrations/manager'
import { encodeMessage } from '../../src/integrations/osc/codec'
import { startServer, type RunningServer } from '../../src/server/server'
import { newShow } from '../../src/shared/defaults'
import type { CmdResult, HelloAck } from '../../src/shared/protocol'

const TOKEN = 'tok'
let server: RunningServer | null = null
let manager: IntegrationManager | null = null
const sockets: Socket[] = []

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.disconnect())
  await manager?.close()
  manager = null
  await server?.close()
  server = null
})

async function boot(onOutput = vi.fn()) {
  const engine = new Engine({ initial: newShow() })
  const assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-'))
  server = await startServer({ engine, port: 0, webRoot: null, assetsDir, token: TOKEN, host: '127.0.0.1', portTries: 1, onOutput })
  const rowId = engine.dispatch(null, { type: 'addRow', rowType: 'countdown', fields: { cue: 'Q1', durationMs: 60_000 } }).id!
  return { engine, url: `http://127.0.0.1:${server.port}`, rowId, onOutput }
}

const freePort = () =>
  new Promise<number>((res) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port
      s.close(() => res(p))
    })
  })
const until = async (fn: () => boolean, ms = 2000) => {
  const t0 = Date.now()
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('HTTP API', () => {
  it('is 404 when off, 401 without the key, and works with it', async () => {
    const { engine, url, rowId } = await boot()
    expect((await fetch(`${url}/api/v1/status`)).status).toBe(404)
    engine.dispatch(null, { type: 'setSettings', patch: { api: { enabled: true } } })
    const key = engine.getShow().settings.api.key!
    const noKey = await fetch(`${url}/api/v1/status`)
    expect(noKey.status).toBe(401)
    expect(noKey.headers.get('referrer-policy')).toBe('no-referrer')
    const auth = { authorization: `Bearer ${key}`, 'content-type': 'application/json' }
    const status = (await (await fetch(`${url}/api/v1/status`, { headers: auth })).json()) as { lists: unknown[] }
    expect(status.lists).toHaveLength(1)
    const res = (await (await fetch(`${url}/api/v1/command`, { method: 'POST', headers: auth, body: JSON.stringify({ cmd: { type: 'start' } }) })).json()) as CmdResult
    expect(res.ok).toBe(true)
    const state = (await (await fetch(`${url}/api/v1/state`, { headers: auth })).json()) as { row: { id: string } }
    expect(state.row.id).toBe(rowId)
    // ?key= only works on /do
    expect((await fetch(`${url}/api/v1/state?key=${key}`)).status).toBe(401)
    expect((await fetch(`${url}/api/v1/do/pause?key=${key}`)).status).toBe(200)
    expect(engine.activeList().run?.pausedAt).not.toBeNull()
    const settings = await fetch(`${url}/api/v1/command`, {
      method: 'POST', headers: auth, body: JSON.stringify({ cmd: { type: 'setSettings', patch: { controlPin: '1111' } } }),
    })
    expect(settings.status).toBe(403)
    const log = (await (await fetch(`${url}/api/v1/lists/${engine.activeList().id}/log`, { headers: auth })).json()) as { log: { type: string }[] }
    expect(log.log.map((e) => e.type)).toEqual(['start', 'pause'])
  })

  it('toggleOutput: API with key yes, remote socket no, desktop socket yes', async () => {
    const { engine, url, onOutput } = await boot()
    engine.dispatch(null, { type: 'setSettings', patch: { api: { enabled: true } } })
    const key = engine.getShow().settings.api.key!
    await fetch(`${url}/api/v1/command`, {
      method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ cmd: { type: 'toggleOutput', kind: 'presenter' } }),
    })
    expect(onOutput).toHaveBeenCalledWith('presenter', engine.activeList().id)
    const remote = connect(url, { transports: ['websocket'], forceNew: true })
    const desk = connect(url, { transports: ['websocket'], forceNew: true })
    sockets.push(remote, desk)
    const helloR = (await remote.emitWithAck('hello', { role: 'control', listId: null })) as HelloAck
    expect(helloR.desktopSettings).toBeUndefined()
    const helloD = (await desk.emitWithAck('hello', { role: 'control', listId: null, token: TOKEN })) as HelloAck
    expect(helloD.desktopSettings?.api.key).toBe(key)
    expect(((await remote.emitWithAck('cmd', { listId: null, cmd: { type: 'toggleOutput', kind: 'ndi' } })) as CmdResult).error).toBe('forbidden')
    expect(((await desk.emitWithAck('cmd', { listId: null, cmd: { type: 'toggleOutput', kind: 'ndi' } })) as CmdResult).ok).toBe(true)
    expect(onOutput).toHaveBeenCalledTimes(2)
  })

  it('controls can fetch the log; displays cannot', async () => {
    const { url } = await boot()
    const ctl = connect(url, { transports: ['websocket'], forceNew: true })
    const disp = connect(url, { transports: ['websocket'], forceNew: true })
    sockets.push(ctl, disp)
    await ctl.emitWithAck('hello', { role: 'control', listId: null, token: TOKEN })
    await disp.emitWithAck('hello', { role: 'display', listId: null })
    await ctl.emitWithAck('cmd', { listId: null, cmd: { type: 'start' } })
    const ok = (await ctl.emitWithAck('log:get', {})) as { ok: boolean; report: { rows: unknown[] } }
    expect(ok.report.rows).toHaveLength(1)
    expect(((await disp.emitWithAck('log:get', {})) as { ok: boolean }).ok).toBe(false)
  })
})

describe('integration listeners', () => {
  it('OSC /global/fire and TCP FireNext$ start timers; TCP pushes JSON state', async () => {
    const { engine } = await boot()
    const oscPort = await freePort()
    const tcpPort = await freePort()
    manager = new IntegrationManager({ engine, onOutput: vi.fn(), log: () => {}, warn: () => {} })
    engine.dispatch(null, {
      type: 'setSettings',
      patch: { osc: { enabled: true, inPort: oscPort, bind: '127.0.0.1' }, tcp: { enabled: true, port: tcpPort, bind: '127.0.0.1' } },
    })
    await manager.apply(engine.getShow().settings)
    expect(manager.getStatus()).toEqual({ osc: { running: true }, tcp: { running: true } })

    const udp = dgram.createSocket('udp4')
    udp.send(encodeMessage('/global/fire'), oscPort, '127.0.0.1')
    await until(() => engine.activeList().run != null)
    udp.close()
    engine.dispatch(null, { type: 'stop' })

    const lines: string[] = []
    const client = net.connect(tcpPort, '127.0.0.1')
    client.setEncoding('utf8')
    client.on('data', (d: string) => lines.push(...d.split('\n').filter(Boolean)))
    await until(() => lines.length > 0)
    client.write('Fire')
    client.write('Next$')
    await until(() => engine.activeList().run != null)
    await until(() => lines.some((l) => JSON.parse(l).phase === 'running'))
    client.write('Bogus$')
    await until(() => lines.some((l) => l.includes('unknown command')))
    client.destroy()
  })

  it('a busy port is reported, not thrown', async () => {
    const { engine } = await boot()
    const blocker = net.createServer().listen(0, '127.0.0.1')
    await new Promise((r) => blocker.once('listening', r))
    const busy = (blocker.address() as net.AddressInfo).port
    const warn = vi.fn()
    manager = new IntegrationManager({ engine, onOutput: vi.fn(), log: () => {}, warn })
    engine.dispatch(null, { type: 'setSettings', patch: { tcp: { enabled: true, port: busy, bind: '127.0.0.1' } } })
    await manager.apply(engine.getShow().settings)
    expect(manager.getStatus().tcp.running).toBe(false)
    expect(warn).toHaveBeenCalled()
    blocker.close()
  })
})

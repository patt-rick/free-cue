import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { io as connect, type Socket } from 'socket.io-client'
import { Engine } from '../../src/engine/engine'
import { newShow } from '../../src/shared/defaults'
import type { CmdResult, HelloAck } from '../../src/shared/protocol'
import type { PublicList } from '../../src/shared/types'
import { startServer, type RunningServer } from '../../src/server/server'
import { PinGuard, isLoopback, originAllowed } from '../../src/server/auth'

const TOKEN = 'test-token'
let server: RunningServer | null = null
const sockets: Socket[] = []

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.disconnect())
  await server?.close()
  server = null
})

async function boot(opts: { pin?: string } = {}) {
  const show = newShow()
  if (opts.pin) show.settings.controlPin = opts.pin
  const engine = new Engine({ initial: show })
  const assetsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-assets-'))
  server = await startServer({ engine, port: 0, webRoot: null, assetsDir, token: TOKEN, host: '127.0.0.1', portTries: 1 })
  return { engine, url: `http://127.0.0.1:${server.port}` }
}

function client(url: string): Socket {
  const s = connect(url, { transports: ['websocket'], forceNew: true })
  sockets.push(s)
  return s
}

const hello = (s: Socket, body: object) => s.emitWithAck('hello', body) as Promise<HelloAck>
const cmd = (s: Socket, body: object) => s.emitWithAck('cmd', body) as Promise<CmdResult>
const stateWhere = (s: Socket, pred: (l: PublicList) => boolean) =>
  new Promise<PublicList>((res) => {
    const on = (l: PublicList) => {
      if (pred(l)) {
        s.off('list:state', on)
        res(l)
      }
    }
    s.on('list:state', on)
  })

describe('server', () => {
  it('display hello returns the list, lists and settings', async () => {
    const { url } = await boot()
    const ack = await hello(client(url), { role: 'display', listId: null })
    expect(ack.ok).toBe(true)
    expect(ack.list?.name).toBe('List 1')
    expect(ack.lists).toHaveLength(1)
    expect(ack.settings?.pinSet).toBe(false)
    expect(typeof ack.settings?.serverUtcOffsetMin).toBe('number')
  })

  it('a command from a controller is broadcast to the room', async () => {
    const { url } = await boot()
    const ctl = client(url)
    const disp = client(url)
    await hello(ctl, { role: 'control', listId: null, token: TOKEN })
    await hello(disp, { role: 'display', listId: null })
    const add = await cmd(ctl, { listId: null, cmd: { type: 'addRow', rowType: 'countdown' } })
    expect(add.ok).toBe(true)
    const got = stateWhere(disp, (l) => l.run != null)
    expect((await cmd(ctl, { listId: null, cmd: { type: 'start' } })).ok).toBe(true)
    const state = await got
    expect(state.run?.rowId).toBe(add.id)
  })

  it('displays cannot send commands', async () => {
    const { url } = await boot()
    const disp = client(url)
    await hello(disp, { role: 'display', listId: null })
    expect((await cmd(disp, { listId: null, cmd: { type: 'stop' } })).error).toBe('forbidden')
  })

  it('invalid commands are rejected', async () => {
    const { url } = await boot()
    const ctl = client(url)
    await hello(ctl, { role: 'control', listId: null, token: TOKEN })
    expect((await cmd(ctl, { listId: null, cmd: { type: 'adjust', ms: 'x' } })).error).toBe('invalid command')
  })

  it('without the token a controller needs the PIN; 5 wrong tries lock it', async () => {
    const { url } = await boot({ pin: '1234' })
    expect((await hello(client(url), { role: 'control', listId: null })).error).toBe('pin')
    for (let i = 0; i < 5; i++) {
      expect((await hello(client(url), { role: 'control', listId: null, pin: '0000' })).error).toBe('pin')
    }
    expect((await hello(client(url), { role: 'control', listId: null, pin: '1234' })).error).toBe('locked')
  })

  it('accepts the right PIN, and the token without a PIN', async () => {
    const { url } = await boot({ pin: '1234' })
    expect((await hello(client(url), { role: 'control', listId: null, pin: '1234' })).ok).toBe(true)
    const desk = await hello(client(url), { role: 'control', listId: null, token: TOKEN })
    expect(desk.ok).toBe(true)
    expect(desk.desktop).toBe(true)
  })

  it('only the desktop may change settings', async () => {
    const { url } = await boot()
    const remote = client(url)
    await hello(remote, { role: 'control', listId: null })
    expect((await cmd(remote, { listId: null, cmd: { type: 'setSettings', patch: { controlPin: '9999' } } })).error).toBe('forbidden')
  })

  it('clock returns server time', async () => {
    const { url } = await boot()
    const s = client(url)
    const res = (await s.emitWithAck('clock', { t0: 5 })) as { t0: number; server: number }
    expect(res.t0).toBe(5)
    expect(Math.abs(res.server - Date.now())).toBeLessThan(1000)
  })

  it('rejects cross-site origins and bad asset names', async () => {
    const { url } = await boot()
    const evil = await fetch(`${url}/api/health`, { headers: { origin: 'http://evil.example' } })
    expect(evil.status).toBe(403)
    expect((await fetch(`${url}/api/health`)).status).toBe(200)
    expect((await fetch(`${url}/media/..%2Fshow.json`)).status).toBe(404)
  })

  it('asset upload requires the token and an image', async () => {
    const { url } = await boot()
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const denied = await fetch(`${url}/api/assets`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png })
    expect(denied.status).toBe(403)
    const ok = await fetch(`${url}/api/assets`, {
      method: 'POST', headers: { 'content-type': 'image/png', 'x-freecue-token': TOKEN }, body: png,
    })
    const body = (await ok.json()) as { url: string }
    expect(body.url).toMatch(/^\/media\/[a-f0-9]{16}\.png$/)
    const served = await fetch(url + body.url)
    expect(served.headers.get('x-content-type-options')).toBe('nosniff')
    const notImage = await fetch(`${url}/api/assets`, {
      method: 'POST', headers: { 'content-type': 'image/png', 'x-freecue-token': TOKEN }, body: Buffer.from('hello'),
    })
    expect(notImage.status).toBe(400)
  })
})

describe('auth helpers', () => {
  it('isLoopback', () => {
    for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) expect(isLoopback(a)).toBe(true)
    for (const a of ['192.168.1.5', '::ffff:10.0.0.1', '', undefined]) expect(isLoopback(a)).toBe(false)
  })
  it('originAllowed', () => {
    expect(originAllowed(undefined, 'x:1')).toBe(true)
    expect(originAllowed('http://10.0.0.2:4410', '10.0.0.2:4410')).toBe(true)
    expect(originAllowed('http://evil.example', '10.0.0.2:4410')).toBe(false)
  })
  it('PinGuard global cap', () => {
    const g = new PinGuard({ perIp: 5, total: 3 })
    g.check('a', '1', '9')
    g.check('b', '1', '9')
    g.check('c', '1', '9')
    expect(g.check('d', '9', '9')).toBe('locked')
  })
})

describe('DNS rebinding', () => {
  it('rejects requests whose Host is not this machine', async () => {
    const { hostAllowed } = await import('../../src/server/auth')
    const lan = () => ['192.168.1.20', 'studio-pc']
    expect(hostAllowed('127.0.0.1:4410', lan)).toBe(true)
    expect(hostAllowed('localhost:5173', lan)).toBe(true)
    expect(hostAllowed('[::1]:4410', lan)).toBe(true)
    expect(hostAllowed('192.168.1.20:4410', lan)).toBe(true)
    expect(hostAllowed('studio-pc:4410', lan)).toBe(true)
    expect(hostAllowed('evil.example:4410', lan)).toBe(false)
    expect(hostAllowed(undefined, lan)).toBe(false)
  })
  it('the live server refuses a rebinding Host header', async () => {
    const { url } = await boot()
    const http = await import('node:http')
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(`${url}/api/health`, { headers: { host: 'evil.example:4410' } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })
    expect(status).toBe(403)
  })
})

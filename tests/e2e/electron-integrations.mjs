// Drive the real Electron app over CDP: enable OSC, TCP and the HTTP API in Preferences → Integrations,
// then control the show with each. Run the app first with: npx electron . --remote-debugging-port=9333
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import net from 'node:net'
import { chromium } from 'playwright-core'

const OSC_PORT = 4791
const TCP_PORT = 31611
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (m) => console.log(`  • ${m}`)

const ws = (await (await fetch('http://127.0.0.1:9333/json/version')).json()).webSocketDebuggerUrl.replace('localhost', '127.0.0.1')
const browser = await chromium.connectOverCDP(ws)
const control = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('#/control'))
assert.ok(control, 'control window not found')

// close anything left open by an earlier run
for (let i = 0; i < 5 && (await control.locator('.fc-overlay').count()) > 0; i++) {
  await control.keyboard.press('Escape')
  await sleep(150)
}
// make sure there is a timer and nothing is running
if ((await control.locator('.fc-row').count()) === 0) {
  await control.locator('.fc-menu-btn', { hasText: 'New timer' }).click()
  await control.locator('.fc-menu-item', { hasText: 'New timer…' }).click()
  await control.locator('.fc-field', { hasText: 'Name' }).locator('input').fill('Integration test')
  await control.getByRole('button', { name: 'Insert' }).click()
}
if ((await control.locator('.fc-row.running').count()) > 0) await control.locator('.fc-commandbar button', { hasText: 'Stop' }).click()

await control.locator('.fc-menu-btn', { hasText: 'Options' }).click()
await control.locator('.fc-menu-item', { hasText: 'Preferences' }).click()
await control.locator('.fc-prefs-tabs button', { hasText: 'Integrations' }).click()
const section = (title) => control.locator('.fc-integrations section', { has: control.locator('h4', { hasText: title }) })

const osc = section('OSC')
await osc.getByLabel('OSC port').fill(String(OSC_PORT))
if (await osc.getByRole('button', { name: 'Save' }).isEnabled()) await osc.getByRole('button', { name: 'Save' }).click()
const oscOn = osc.getByRole('checkbox', { name: /Receive and send OSC/ })
if (!(await oscOn.isChecked())) await oscOn.click()
for (let i = 0; i < 30 && !(await oscOn.isChecked()); i++) await sleep(100)
assert.ok(await oscOn.isChecked(), 'oscOn did not turn on')
const tcp = section('TCP')
await tcp.getByLabel('TCP port').fill(String(TCP_PORT))
if (await tcp.getByRole('button', { name: 'Save' }).isEnabled()) await tcp.getByRole('button', { name: 'Save' }).click()
const tcpOn = tcp.getByRole('checkbox', { name: /Accept TCP control/ })
if (!(await tcpOn.isChecked())) await tcpOn.click()
for (let i = 0; i < 30 && !(await tcpOn.isChecked()); i++) await sleep(100)
assert.ok(await tcpOn.isChecked(), 'tcpOn did not turn on')
const api = section('HTTP API')
const apiOn = api.getByRole('checkbox', { name: /Enable the HTTP API/ })
if (!(await apiOn.isChecked())) await apiOn.click()
for (let i = 0; i < 30 && !(await apiOn.isChecked()); i++) await sleep(100)
assert.ok(await apiOn.isChecked(), 'apiOn did not turn on')
await osc.locator('.fc-status', { hasText: 'Running' }).waitFor({ timeout: 5000 })
await tcp.locator('.fc-status', { hasText: 'Running' }).waitFor({ timeout: 5000 })
const key = (await api.locator('.fc-key').innerText()).trim()
assert.match(key, /^[a-f0-9]{32}$/)
await control.keyboard.press('Escape')
log('OSC, TCP and the HTTP API enabled through Preferences → Integrations')

const running = () => control.locator('.fc-row.running').count()

const udp = dgram.createSocket('udp4')
const osc1 = Buffer.concat([Buffer.from('/global/fire\0\0\0\0'), Buffer.from(',\0\0\0')])
udp.send(osc1, OSC_PORT, '127.0.0.1')
for (let i = 0; i < 30 && (await running()) === 0; i++) await sleep(100)
assert.equal(await running(), 1, 'OSC /global/fire did not start a timer')
udp.close()
log('OSC /global/fire started the timer')
await control.locator('.fc-commandbar button', { hasText: 'Stop' }).click()
await sleep(300)

const lines = []
const sock = net.connect(TCP_PORT, '127.0.0.1')
sock.setEncoding('utf8')
sock.on('data', (d) => lines.push(...d.split('\n').filter(Boolean)))
await new Promise((r) => sock.once('connect', r))
sock.write('FireNext$')
for (let i = 0; i < 30 && (await running()) === 0; i++) await sleep(100)
assert.equal(await running(), 1, 'TCP FireNext$ did not start a timer')
for (let i = 0; i < 30 && !lines.some((l) => JSON.parse(l).phase === 'running'); i++) await sleep(100)
assert.ok(lines.some((l) => JSON.parse(l).phase === 'running'), 'no running state pushed over TCP')
sock.destroy()
log('TCP FireNext$ started the timer and the JSON state feed reported it')

const res = await fetch(`http://127.0.0.1:4410/api/v1/do/pause?key=${key}`)
assert.equal(res.status, 200)
await control.locator('.fc-commandbar button', { hasText: 'Resume' }).waitFor({ timeout: 3000 })
log('HTTP /api/v1/do/pause paused it (the desktop shows Resume)')
const state = await (await fetch('http://127.0.0.1:4410/api/v1/state', { headers: { authorization: `Bearer ${key}` } })).json()
assert.equal(state.phase, 'paused')
log(`HTTP /api/v1/state reports ${state.phase} at ${state.display}`)

await browser.close()
console.log('ELECTRON INTEGRATIONS PASSED')

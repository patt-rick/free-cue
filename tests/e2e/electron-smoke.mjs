// Drive the real Electron app over CDP (no OS-level input): add a timer, start it, toggle every output.
// Run the app first with: npx electron . --remote-debugging-port=9333
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pages = async () => (await (await fetch('http://127.0.0.1:9333/json/list')).json()).filter((p) => p.type === 'page')
const ws = (await (await fetch('http://127.0.0.1:9333/json/version')).json()).webSocketDebuggerUrl.replace('localhost', '127.0.0.1')
const browser = await chromium.connectOverCDP(ws)
const all = browser.contexts().flatMap((c) => c.pages())
const control = all.find((p) => p.url().includes('#/control'))
assert.ok(control, 'control window not found')
const log = (m) => console.log(`  • ${m}`)

const status = () => control.evaluate(() => window.freecue.outputs.status())
assert.ok(await control.evaluate(() => !!window.freecue?.token), 'desktop window has no launch token')
log('control window has the preload bridge and launch token')

if ((await control.locator('.fc-row').count()) === 0) {
  await control.locator('.fc-menu-btn', { hasText: 'New timer' }).click()
  await control.locator('.fc-menu-item', { hasText: 'New timer…' }).click()
  await control.locator('.fc-field', { hasText: 'Name' }).locator('input').fill('Opening keynote')
  await control.locator('.fc-field', { hasText: 'Duration' }).locator('input').fill('2:00')
  await control.getByRole('button', { name: 'Insert' }).click()
}
if ((await control.locator('.fc-row.running').count()) === 0) await control.locator('button[title^="Start the cued"]').click()
await control.locator('.fc-row.running').waitFor()
log('timer started from the desktop window')

const before = (await pages()).length
const key = { Preview: 'preview', Presenter: 'presenter', Fullscreen: 'fullscreen' }
for (const kind of ['Preview', 'Presenter', 'Fullscreen']) {
  if (!(await status())[key[kind]]) await control.locator('.fc-out', { hasText: kind }).click()
  await sleep(1500)
}
const st = await status()
assert.ok(st.preview && st.presenter && st.fullscreen, `outputs not all open: ${JSON.stringify(st)}`)
const urls = (await pages()).map((p) => p.url)
assert.ok(urls.some((u) => u.includes('output=fullscreen')) && urls.some((u) => u.includes('#/presenter')) && urls.some((u) => u.includes('output=preview')))
log(`Preview, Presenter and Fullscreen windows opened (${(await pages()).length - before} new pages)`)

const ndiBtn = control.locator('.fc-out', { hasText: 'NDI' })
if (await ndiBtn.isEnabled()) {
  if (!(await status()).ndi.lists.length) await ndiBtn.click()
  await sleep(2500)
  const s2 = await status()
  assert.ok(s2.ndi.lists.length === 1, `NDI not active: ${JSON.stringify(s2.ndi)}`)
  log('NDI stream started')
} else {
  log(`NDI button disabled: ${await ndiBtn.getAttribute('title')}`)
}

if (process.argv.includes('--leave-open')) {
  log('leaving outputs open')
} else {
  for (const kind of ['Preview', 'Presenter', 'Fullscreen']) await control.locator('.fc-out', { hasText: kind }).click()
  if (await ndiBtn.isEnabled() && (await status()).ndi.lists.length) await ndiBtn.click()
  await sleep(1500)
  const s3 = await status()
  assert.ok(!s3.preview && !s3.presenter && !s3.fullscreen, 'outputs did not close')
  log('all outputs closed again')
}
await browser.close()
console.log('ELECTRON SMOKE PASSED')

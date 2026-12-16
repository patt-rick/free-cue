// End-to-end smoke test: headless server + two control pages + a display page, driven over CDP.
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { launchBrowser } from './harness.mjs'

const PORT = 4490
const base = `http://127.0.0.1:${PORT}`
const log = (m) => console.log(`  • ${m}`)

const server = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/serve.ts'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'inherit'],
})
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server did not start')), 30_000)
  server.stdout.on('data', (d) => {
    if (String(d).includes('FREECUE_READY')) {
      clearTimeout(t)
      resolve()
    }
  })
  server.on('exit', (c) => reject(new Error(`server exited ${c}`)))
})

const b = await launchBrowser({ port: 9341 })
let failed = false
try {
  const control = await b.context.newPage()
  await control.setViewportSize({ width: 1400, height: 820 })
  await control.goto(`${base}/#/control`)
  await control.getByText('Click here to add a timer').waitFor()
  log('control page loads with the empty state')

  // the + adds a row straight away (no dialog), and Undo removes it
  await control.getByText('Click here to add a timer').click()
  await control.locator('.fc-row.cued').waitFor()
  assert.equal(await control.locator('.fc-overlay').count(), 0)
  await control.locator('.fc-add-round').click()
  await control.locator('.fc-row:not(.fc-row-tail)').nth(1).waitFor()
  assert.equal(await control.locator('.fc-overlay').count(), 0)
  log('the + buttons add countdown rows directly, without a dialog')
  await control.keyboard.press('Control+z')
  await control.keyboard.press('Control+z')
  await control.getByText('Click here to add a timer').waitFor()

  // New timer dialog (New timer → New timer…): 0:05 countdown, alert 1 at 0:03, alert 2 at 0:01
  await control.locator('.fc-menu-btn', { hasText: 'New timer' }).click()
  await control.locator('.fc-menu-item', { hasText: 'New timer…' }).click()
  await control.getByLabel('Type').selectOption('countdown')
  await control.locator('.fc-field', { hasText: 'Name' }).locator('input').fill('Keynote')
  await control.locator('.fc-field', { hasText: 'Duration' }).locator('input').fill('0:05')
  await control.getByLabel('Alert 1 time left').fill('0:03')
  await control.getByLabel('Use alert 2').check()
  await control.getByLabel('Alert 2 time left').fill('0:01')
  await control.getByRole('button', { name: 'Insert' }).click()
  await control.locator('.fc-row.cued', { hasText: 'Keynote' }).waitFor()
  log('a countdown is created from the dialog and cued')

  const display = await b.context.newPage()
  await display.setViewportSize({ width: 960, height: 540 })
  await display.goto(`${base}/#/display`)
  await display.locator('[data-testid="digits"]', { hasText: '0:05' }).waitFor()
  assert.equal(await display.locator('.fc-display').getAttribute('data-state'), 'idle')
  log('display shows the cued timer idle at 0:05')

  await control.locator('body').click({ position: { x: 5, y: 700 } })
  await control.keyboard.press('Space')
  await display.locator('.fc-display[data-state="normal"]').waitFor({ timeout: 3000 })
  log('Space starts the timer; display turns normal')
  await display.locator('.fc-display[data-state="alert1"]').waitFor({ timeout: 4000 })
  log('display reaches alert 1 (orange)')
  const bg = await display.locator('.fc-display').evaluate((el) => getComputedStyle(el).backgroundColor)
  assert.equal(bg, 'rgb(255, 140, 0)')
  await display.locator('.fc-display[data-state="alert2"]').waitFor({ timeout: 4000 })
  log('display reaches alert 2 (red)')
  await display.locator('[data-testid="digits"]', { hasText: /^0:00$/ }).waitFor({ timeout: 4000 })
  await display.waitForTimeout(800)
  assert.equal(await display.locator('[data-testid="digits"]').innerText(), '0:00')
  log('hold end action freezes at 0:00 (no "+")')

  // message
  await control.locator('button[title="Write a message for the presenter"]').click()
  await control.getByRole('textbox', { name: 'Message' }).fill('Please wrap up')
  await control.getByRole('textbox', { name: 'Message' }).press('Enter')
  await control.locator('.fc-commandbar button', { hasText: 'Show' }).click()
  await display.locator('.fc-message', { hasText: 'Please wrap up' }).waitFor({ timeout: 3000 })
  log('message shows on the display')

  // second controller pauses; first controller sees Resume
  await control.locator('.fc-commandbar button', { hasText: 'Restart' }).click()
  const remote = await b.context.newPage()
  await remote.goto(`${base}/#/control`)
  await remote.locator('.fc-commandbar button', { hasText: 'Pause' }).click()
  await control.locator('.fc-commandbar button', { hasText: 'Resume' }).waitFor({ timeout: 3000 })
  await display.locator('.fc-display[data-state="paused"]').waitFor({ timeout: 3000 })
  log('a second controller pauses; the first sees Resume and the display goes grey')

  // hide
  await control.keyboard.press('Control+b')
  await display.locator('.fc-display[data-state="hidden"]').waitFor({ timeout: 3000 })
  log('Ctrl+B blacks out the display')

  // ---- phase 2 ----
  await control.keyboard.press('Control+b') // un-hide
  // import 3 rows by pasting spreadsheet cells
  await control.locator('.fc-menu-btn', { hasText: 'File' }).click()
  await control.locator('.fc-menu-item', { hasText: 'Import timers' }).click()
  const TAB = String.fromCharCode(9)
  const cells = [['Cue', 'Name', 'Duration'], ['Q10', 'Panel', '0:20'], ['Q11', 'Break', '0:30'], ['', 'Section two', '']]
  await control.getByLabel('Pasted cells').fill(cells.map((r) => r.join(TAB)).join('\n'))
  await control.getByRole('button', { name: 'Continue' }).click()
  await control.getByRole('button', { name: /Import 3 rows/ }).click()
  await control.locator('.fc-row', { hasText: 'Panel' }).waitFor()
  await control.locator('.fc-row.heading', { hasText: 'Section two' }).waitFor()
  log('pasted spreadsheet cells import as rows (with a text heading)')

  // message preset: save and show from the menu
  await control.locator('button[title="Write a message for the presenter"]').click()
  await control.getByRole('textbox', { name: 'Message' }).fill('Five minutes left')
  await control.getByRole('button', { name: 'Presets ▾' }).click()
  await control.locator('.fc-menu-item', { hasText: 'Save current message as preset' }).click()
  await control.locator('.fc-presets .fc-menu-item', { hasText: 'Five minutes left' }).click()
  await display.locator('.fc-message', { hasText: 'Five minutes left' }).waitFor({ timeout: 3000 })
  log('a saved message preset shows on the display')

  // speed: start the imported Panel row and speed it up
  await control.locator('.fc-row', { hasText: 'Panel' }).click({ button: 'right' })
  await control.locator('.fc-context .fc-menu-item', { hasText: 'Start now' }).click()
  await control.locator('button[title="Run faster"]').click()
  await control.locator('.fc-speed-readout', { hasText: '105%' }).waitFor({ timeout: 3000 })
  await control.locator('.fc-tile-speed', { hasText: '105%' }).waitFor({ timeout: 3000 })
  log('+5% speed shows on the timer tile')

  // report lists the runs so far
  await control.locator('.fc-menu-btn', { hasText: 'Options' }).click()
  await control.locator('.fc-menu-item', { hasText: 'Show report' }).click()
  await control.locator('.fc-import-table.report tbody tr').nth(1).waitFor({ timeout: 4000 })
  const reportRows = await control.locator('.fc-import-table.report tbody tr').count()
  assert.ok(reportRows >= 2, `report rows: ${reportRows}`)
  await control.keyboard.press('Escape')
  log(`the show report lists ${reportRows} runs`)

  // presenter route renders
  const presenter = await b.context.newPage()
  await presenter.goto(`${base}/#/presenter`)
  assert.equal(await presenter.locator('.fc-pr-presets button', { hasText: '20' }).isVisible(), false)
  await presenter.locator('.fc-presenter').hover()
  await presenter.locator('.fc-pr-presets button', { hasText: '20' }).waitFor()
  log('presenter controls stay hidden until hover, then show the presets')
} catch (err) {
  failed = true
  console.error(err)
} finally {
  await b.close()
  server.kill()
}
console.log(failed ? 'E2E FAILED' : 'E2E PASSED')
process.exit(failed ? 1 : 0)

// Launch chrome-headless-shell with a CDP port and connect Playwright over CDP.
// (chromium.launch() hangs on some Windows machines with aggressive antivirus; CDP does not.)
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

function findShell() {
  if (process.env.HEADLESS_SHELL && fs.existsSync(process.env.HEADLESS_SHELL)) return process.env.HEADLESS_SHELL
  const root = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright')
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse() : []
  for (const d of dirs) {
    const exe = path.join(root, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe')
    if (fs.existsSync(exe)) return exe
  }
  throw new Error('chrome-headless-shell not found. Run: npx playwright install chromium-headless-shell')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function launchBrowser({ port = 9339 } = {}) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-shell-'))
  const proc = spawn(findShell(), ['--headless', `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, '--no-first-run', 'about:blank'], {
    stdio: 'ignore',
  })
  let ws = null
  for (let i = 0; i < 50 && !ws; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`)
      ws = (await r.json()).webSocketDebuggerUrl.replace('localhost', '127.0.0.1')
    } catch {
      await sleep(200)
    }
  }
  if (!ws) {
    proc.kill()
    throw new Error('headless shell did not start')
  }
  const browser = await chromium.connectOverCDP(ws)
  const context = browser.contexts()[0] ?? (await browser.newContext())
  return {
    browser,
    context,
    async close() {
      await browser.close().catch(() => {})
      proc.kill()
    },
  }
}

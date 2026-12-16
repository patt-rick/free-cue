import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../src/shared/protocol'
import { Updater, type UpdaterLike } from '../../src/main/updater'

class FakeUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = true
  allowPrerelease = true
  allowDowngrade = true
  checks = 0
  downloads = 0
  installs: [boolean | undefined, boolean | undefined][] = []
  nextCheck: () => void = () => this.emit('update-not-available', {})
  async checkForUpdates() {
    this.checks++
    this.emit('checking-for-update')
    this.nextCheck()
  }
  async downloadUpdate() {
    this.downloads++
  }
  quitAndInstall(a?: boolean, b?: boolean) {
    this.installs.push([a, b])
  }
}

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-upd-'))
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(dir, { recursive: true, force: true })
})

function make(opts: { enabled?: boolean; confirm?: boolean; auto?: boolean } = {}) {
  const fake = new FakeUpdater()
  const prefsFile = path.join(dir, 'update.json')
  if (opts.auto === false) fs.writeFileSync(prefsFile, JSON.stringify({ auto: false }))
  const sent: UpdateState[] = []
  let allowed = false
  const confirmInstall = vi.fn(async () => opts.confirm ?? true)
  const u = new Updater({
    updater: fake as unknown as UpdaterLike,
    current: '0.2.2',
    enabled: opts.enabled ?? true,
    prefsFile,
    log: () => {},
    send: (s) => sent.push(s),
    confirmInstall,
    allowQuit: (on) => {
      allowed = on
    },
    firstCheckMs: 1000,
    intervalMs: 10_000,
    installTimeoutMs: 5_000,
  })
  return { u, fake, sent, prefsFile, confirmInstall, allowed: () => allowed }
}

describe('Updater', () => {
  it('never installs on quit, and refuses prereleases and downgrades', () => {
    const { fake } = make()
    expect(fake.autoInstallOnAppQuit).toBe(false)
    expect(fake.allowPrerelease).toBe(false)
    expect(fake.allowDowngrade).toBe(false)
    expect(fake.autoDownload).toBe(true)
  })

  it('auto on: checks after start and again on the interval', async () => {
    const { u, fake } = make()
    u.start()
    expect(fake.checks).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.checks).toBe(1)
    expect(u.getState().status).toBe('none')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fake.checks).toBe(2)
    u.stop()
    await vi.advanceTimersByTimeAsync(50_000)
    expect(fake.checks).toBe(2)
  })

  it('auto on: a found update downloads and becomes ready', async () => {
    const { u, fake } = make()
    fake.nextCheck = () => fake.emit('update-available', { version: '0.3.0' })
    await u.check()
    expect(u.getState()).toMatchObject({ status: 'downloading', version: '0.3.0' })
    fake.emit('download-progress', { percent: 41.6 })
    expect(u.getState().percent).toBe(42)
    fake.emit('update-downloaded', { version: '0.3.0' })
    expect(u.getState()).toMatchObject({ status: 'ready', version: '0.3.0' })
  })

  it('auto off: no check on start; a manual check offers the download', async () => {
    const { u, fake } = make({ auto: false })
    expect(fake.autoDownload).toBe(false)
    u.start()
    await vi.advanceTimersByTimeAsync(100_000)
    expect(fake.checks).toBe(0)
    fake.nextCheck = () => fake.emit('update-available', { version: '0.3.0' })
    await u.check()
    expect(u.getState().status).toBe('available')
    await u.download()
    expect(fake.downloads).toBe(1)
  })

  it('install asks first and does nothing when cancelled', async () => {
    const { u, fake, confirmInstall, allowed } = make({ confirm: false })
    fake.emit('update-downloaded', { version: '0.3.0' })
    expect(await u.install()).toBe(false)
    expect(confirmInstall).toHaveBeenCalledWith('0.3.0')
    expect(fake.installs).toEqual([])
    expect(allowed()).toBe(false)
  })

  it('install after confirmation lets the window close, then installs silently and relaunches', async () => {
    const { u, fake, allowed } = make({ confirm: true })
    fake.emit('update-downloaded', { version: '0.3.0' })
    expect(await u.install()).toBe(true)
    expect(allowed()).toBe(true)
    expect(fake.installs).toEqual([[true, true]])
  })

  it('install is refused until an update is ready', async () => {
    const { u, fake, confirmInstall } = make()
    expect(await u.install()).toBe(false)
    expect(confirmInstall).not.toHaveBeenCalled()
    expect(fake.installs).toEqual([])
  })

  it('errors become a quiet status, never a throw', async () => {
    const { u, fake } = make()
    fake.checkForUpdates = async () => {
      throw new Error('getaddrinfo ENOTFOUND github.com')
    }
    await expect(u.check()).resolves.toBeUndefined()
    expect(u.getState()).toMatchObject({ status: 'error', error: 'No internet connection' })
    fake.emit('error', new Error('boom'))
    expect(u.getState().error).toBe('boom')
  })

  it('setAuto saves the choice and turns background downloads on and off', () => {
    const { u, fake, prefsFile, sent } = make()
    u.setAuto(false)
    expect(JSON.parse(fs.readFileSync(prefsFile, 'utf8'))).toEqual({ auto: false })
    expect(fake.autoDownload).toBe(false)
    expect(sent.at(-1)?.auto).toBe(false)
    expect(make().u.getState().auto).toBe(false)
  })

  it('disabled builds report disabled and do nothing', async () => {
    const { u, fake } = make({ enabled: false })
    expect(u.getState().status).toBe('disabled')
    u.start()
    await u.check()
    await vi.advanceTimersByTimeAsync(100_000)
    expect(fake.checks).toBe(0)
    expect(await u.install()).toBe(false)
  })

  it('an installer that fails to start puts the quit guard and the checks back', async () => {
    const { u, fake, allowed } = make()
    fake.emit('update-downloaded', { version: '0.3.0' })
    fake.quitAndInstall = () => {
      fake.emit('error', new Error('installer is missing'))
    }
    expect(await u.install()).toBe(false)
    expect(allowed()).toBe(false)
    expect(u.getState().status).toBe('error')
    expect(u.getState().error).toContain('installer is missing')
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.checks).toBe(1)
  })

  it('if the app is still running after the install timeout, it recovers too', async () => {
    const { u, fake, allowed } = make()
    fake.emit('update-downloaded', { version: '0.3.0' })
    expect(await u.install()).toBe(true)
    expect(allowed()).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(allowed()).toBe(false)
    expect(u.getState().status).toBe('error')
  })

  it('toggling automatic during a check never leaves an extra loop', async () => {
    const { u, fake } = make()
    let finish: () => void = () => {}
    fake.checkForUpdates = () => {
      fake.checks++
      return new Promise<void>((r) => (finish = r))
    }
    u.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(fake.checks).toBe(1)
    u.setAuto(false)
    u.setAuto(true)
    finish()
    await vi.advanceTimersByTimeAsync(1000)
    // only the new loop's first check runs
    expect(fake.checks).toBe(2)
    finish()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fake.checks).toBe(3)
    u.setAuto(false)
    finish()
    await vi.advanceTimersByTimeAsync(100_000)
    expect(fake.checks).toBe(3)
  })

  it('a stalled download lets Check now run again', async () => {
    const { u, fake } = make()
    fake.nextCheck = () => fake.emit('update-available', { version: '0.3.0' })
    await u.check()
    expect(u.getState().status).toBe('downloading')
    await u.check()
    expect(fake.checks).toBe(1)
    vi.setSystemTime(Date.now() + 6 * 60_000)
    await u.check()
    expect(fake.checks).toBe(2)
  })
})

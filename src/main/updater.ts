import fs from 'node:fs'
import path from 'node:path'
import type { UpdateState } from '../shared/protocol'

/** The parts of electron-updater's autoUpdater this module uses (a fake stands in for it in tests). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  on(event: string, cb: (...args: never[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface UpdaterDeps {
  updater: UpdaterLike
  current: string
  /** false in dev, in unpacked test builds or when FREECUE_NO_UPDATE is set: the updater reports 'disabled' */
  enabled: boolean
  prefsFile: string
  log: (msg: string) => void
  /** pushes the state to the control window */
  send: (state: UpdateState) => void
  /**
   * Asks the operator before installing (native dialog in the app). Returns false to cancel.
   * Called before anything starts, because electron-updater launches the installer before it quits the app.
   */
  confirmInstall: (version: string) => Promise<boolean>
  /** lets the control window close without its "a timer is running" guard (false puts the guard back) */
  allowQuit: (on: boolean) => void
  firstCheckMs?: number
  intervalMs?: number
  installTimeoutMs?: number
}

const FIRST_CHECK_MS = 20_000
const INTERVAL_MS = 6 * 3_600_000
/** a download with no progress for this long counts as stalled: checking is allowed again */
const STALL_MS = 5 * 60_000
/** if the app is still running this long after quitAndInstall, the installer did not start */
const INSTALL_TIMEOUT_MS = 20_000

function readAuto(file: string): boolean {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as { auto?: unknown }
    return v.auto !== false
  } catch {
    return true
  }
}

/**
 * Checks GitHub releases for a newer FreeCue and downloads it. It never installs by itself:
 * a stage timer must not restart, or be killed by an installer, in the middle of a show.
 * The operator installs with "Restart to update", after a confirmation.
 */
export class Updater {
  private state: UpdateState
  private timers: ReturnType<typeof setTimeout>[] = []
  private busy = false
  /** bumped by stop(): a check loop from an older generation does not re-arm */
  private gen = 0
  private lastProgressAt = 0
  private installing = false

  constructor(private d: UpdaterDeps) {
    this.state = { current: d.current, status: d.enabled ? 'idle' : 'disabled', auto: readAuto(d.prefsFile) }
    if (!d.enabled) return
    const u = d.updater
    u.autoDownload = this.state.auto
    // installing on quit would run a silent installer that kills any FreeCue started meanwhile
    u.autoInstallOnAppQuit = false
    u.allowPrerelease = false
    u.allowDowngrade = false
    u.on('checking-for-update', () => this.set({ status: 'checking', error: undefined }))
    u.on('update-available', (info: { version?: string }) => {
      // with autoDownload on, the download starts now
      this.lastProgressAt = Date.now()
      this.set({ status: this.state.auto ? 'downloading' : 'available', version: info?.version, percent: 0 })
    })
    u.on('update-not-available', () => this.set({ status: 'none', version: undefined, percent: undefined }))
    u.on('download-progress', (p: { percent?: number }) => {
      this.lastProgressAt = Date.now()
      this.set({ status: 'downloading', percent: Math.max(0, Math.min(100, Math.round(p?.percent ?? 0))) })
    })
    u.on('update-downloaded', (info: { version?: string }) => this.set({ status: 'ready', version: info?.version ?? this.state.version, percent: 100 }))
    u.on('error', (err: Error) => {
      this.d.log(`update: ${err?.message ?? err}`)
      if (this.installing) return this.installFailed(err)
      // an offline venue is normal: report it quietly, never throw
      if (this.state.status !== 'ready') this.set({ status: 'error', error: shortError(err) })
    })
  }

  getState(): UpdateState {
    return { ...this.state }
  }

  start(): void {
    if (!this.d.enabled) return
    this.schedule()
  }

  stop(): void {
    this.gen++
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  async check(): Promise<void> {
    if (!this.d.enabled || this.busy) return
    if (this.state.status === 'ready' || this.installing) return
    if (this.state.status === 'downloading' && Date.now() - this.lastProgressAt < STALL_MS) return
    this.busy = true
    try {
      this.set({ lastChecked: Date.now() })
      await this.d.updater.checkForUpdates()
    } catch (err) {
      this.d.log(`update check failed: ${(err as Error)?.message ?? err}`)
      this.set({ status: 'error', error: shortError(err) })
    } finally {
      this.busy = false
    }
  }

  async download(): Promise<void> {
    if (!this.d.enabled || this.state.status !== 'available') return
    this.lastProgressAt = Date.now()
    this.set({ status: 'downloading', percent: 0 })
    try {
      await this.d.updater.downloadUpdate()
    } catch (err) {
      this.d.log(`update download failed: ${(err as Error)?.message ?? err}`)
      this.set({ status: 'error', error: shortError(err) })
    }
  }

  /** Returns true when the install started (the app is about to quit). */
  async install(): Promise<boolean> {
    if (!this.d.enabled || this.state.status !== 'ready' || this.installing) return false
    this.installing = true
    let ok = false
    try {
      ok = await this.d.confirmInstall(this.state.version ?? '')
    } catch (err) {
      this.d.log(`update confirm failed: ${(err as Error)?.message ?? err}`)
    }
    if (!ok) {
      this.installing = false
      return false
    }
    this.d.log(`installing update ${this.state.version ?? ''}`)
    this.d.allowQuit(true)
    this.stop()
    try {
      // electron-updater starts the installer, then quits the app; a missing installer emits 'error' instead
      this.d.updater.quitAndInstall(true, true)
    } catch (err) {
      this.installFailed(err)
      return false
    }
    if (!this.installing) return false
    const t = setTimeout(() => this.installing && this.installFailed(new Error('the installer did not start')), this.d.installTimeoutMs ?? INSTALL_TIMEOUT_MS)
    t.unref?.()
    this.timers.push(t)
    return true
  }

  /** The install did not start: put the quit guard and the checks back, and say so. */
  private installFailed(err: unknown): void {
    this.installing = false
    this.d.log(`update install failed: ${(err as Error)?.message ?? err}`)
    this.d.allowQuit(false)
    this.set({ status: 'error', error: `Could not start the update: ${shortError(err)}. Download it again with Check now.` })
    this.schedule()
  }

  setAuto(auto: boolean): void {
    this.state = { ...this.state, auto }
    try {
      fs.mkdirSync(path.dirname(this.d.prefsFile), { recursive: true })
      fs.writeFileSync(this.d.prefsFile, JSON.stringify({ auto }))
    } catch (err) {
      this.d.log(`could not save update setting: ${(err as Error).message}`)
    }
    if (this.d.enabled) {
      this.d.updater.autoDownload = auto
      this.stop()
      this.schedule()
    }
    this.d.send(this.getState())
  }

  private schedule(): void {
    if (!this.state.auto) return
    const gen = this.gen
    const loop = (ms: number) => {
      const t = setTimeout(() => {
        this.timers = this.timers.filter((x) => x !== t)
        // stop() or a setAuto toggle during the check ends this loop; a newer one may already run
        void this.check().finally(() => gen === this.gen && this.state.auto && loop(this.d.intervalMs ?? INTERVAL_MS))
      }, ms)
      t.unref?.()
      this.timers.push(t)
    }
    loop(this.d.firstCheckMs ?? FIRST_CHECK_MS)
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch }
    this.d.send(this.getState())
  }
}

function shortError(err: unknown): string {
  const msg = String((err as Error)?.message ?? err ?? 'unknown error')
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|net::ERR_/i.test(msg)) return 'No internet connection'
  return msg.split('\n')[0]!.slice(0, 160)
}

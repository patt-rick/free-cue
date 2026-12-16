import path from 'node:path'
import { BrowserWindow, screen, type Rectangle } from 'electron'
import type { Engine } from '../engine/engine'
import { isPaused } from '../shared/timing'
import { NdiOutput, probeNdi, type NdiAvailability } from './ndi'

export type OutputKind = 'fullscreen' | 'presenter' | 'preview' | 'ndi'

export interface OutputStatus {
  fullscreen: string | null
  presenter: string | null
  preview: string | null
  ndi: { available: boolean; reason?: string; lists: string[] }
}

export interface DisplayInfo {
  id: number
  label: string
  primary: boolean
  bounds: Rectangle
}

interface Bound {
  win: BrowserWindow
  listId: string
}

export class OutputManager {
  control: BrowserWindow | null = null
  private fullscreen: Bound | null = null
  private presenter: Bound | null = null
  private presenterOver = false
  private preview: Bound | null = null
  private ndi = new Map<string, NdiOutput>()
  private ndiAvail: NdiAvailability = { available: false, reason: 'checking NDI…' }
  /** web contents allowed to receive the launch token */
  readonly trusted = new Set<number>()

  constructor(
    private readonly engine: Engine,
    private readonly baseUrl: () => string,
    private readonly log: (msg: string) => void,
  ) {
    void probeNdi().then((a) => {
      this.log(a.available ? 'NDI available' : `NDI unavailable: ${a.reason}`)
      this.ndiAvail = a
      this.emitStatus()
    })
    engine.on('listRemoved', ({ removedId, fallbackId }) => {
      for (const b of [this.fullscreen, this.presenter, this.preview]) {
        if (b && b.listId === removedId) this.retarget(b, fallbackId)
      }
      const n = this.ndi.get(removedId)
      if (n) void this.stopNdi(removedId)
      this.emitStatus()
    })
    engine.on('lists', (lists) => {
      // NDI source names follow list renames: restart streams whose name changed.
      for (const [id, out] of this.ndi) {
        const l = lists.find((x) => x.id === id)
        if (l && out.name !== this.ndiName(l.name)) {
          void this.stopNdi(id).then(() => this.startNdi(id))
        }
      }
    })
    engine.on('list', (l) => {
      const out = this.ndi.get(l.id)
      if (out) out.alpha = l.style.ndiAlpha
    })
  }

  private url(route: string): string {
    return `${this.baseUrl()}#${route}`
  }

  private preload(): string {
    return path.join(__dirname, '../preload/index.js')
  }

  private trackTrusted(win: BrowserWindow): void {
    const id = win.webContents.id
    this.trusted.add(id)
    win.on('closed', () => this.trusted.delete(id))
    win.webContents.on('render-process-gone', (_e, details) => {
      this.log(`renderer gone (${details.reason}); reloading`)
      if (!win.isDestroyed()) win.webContents.reload()
    })
  }

  createControl(listId: string): BrowserWindow {
    const win = new BrowserWindow({
      width: 1400,
      height: 860,
      minWidth: 900,
      minHeight: 560,
      title: 'FreeCue',
      backgroundColor: '#f4f5f9',
      show: false,
      webPreferences: { preload: this.preload(), sandbox: true, contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' },
    })
    this.trackTrusted(win)
    win.once('ready-to-show', () => win.show())
    win.on('close', (e) => {
      if (this.quitForUpdate) return
      if (this.timerRunning() && !this.confirmQuit(win)) e.preventDefault()
    })
    win.on('closed', () => {
      this.control = null
      this.closeAll()
    })
    void win.loadURL(this.url(`/control?list=${listId}`))
    this.control = win
    return win
  }

  /** set once the operator confirmed an update install: the app quits without asking again */
  quitForUpdate = false

  /** whether a timer is counting in any list */
  timerRunning(): boolean {
    return this.engine.getShow().lists.some((l) => l.run && !l.run.ended && !isPaused(l.run))
  }

  /** set by main: shows a native confirmation dialog */
  confirmQuit: (win: BrowserWindow) => boolean = () => true

  displays(): DisplayInfo[] {
    const primary = screen.getPrimaryDisplay().id
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `${d.label || `Display ${i + 1}`} (${d.size.width}×${d.size.height})${d.id === primary ? ' · primary' : ''}`,
      primary: d.id === primary,
      bounds: d.bounds,
    }))
  }

  private targetDisplay(): Electron.Display {
    const wanted = this.engine.getShow().settings.fullscreenDisplayId
    const all = screen.getAllDisplays()
    const primary = screen.getPrimaryDisplay()
    return all.find((d) => d.id === wanted) ?? all.find((d) => d.id !== primary.id) ?? primary
  }

  private retarget(b: Bound, listId: string): void {
    b.listId = listId
    const route = b === this.presenter ? `/presenter?list=${listId}` : `/display?list=${listId}&output=${b === this.fullscreen ? 'fullscreen' : 'preview'}`
    void b.win.loadURL(this.url(route))
  }

  private refocusControl(): void {
    if (this.control && !this.control.isDestroyed()) this.control.focus()
  }

  toggle(kind: OutputKind, listId: string): void {
    switch (kind) {
      case 'fullscreen':
        return this.toggleFullscreen(listId)
      case 'presenter':
        return this.togglePresenter(listId)
      case 'preview':
        return this.togglePreview(listId)
      case 'ndi':
        if (this.ndi.has(listId)) void this.stopNdi(listId)
        else void this.startNdi(listId)
        return
    }
  }

  private toggleFullscreen(listId: string): void {
    if (this.fullscreen) {
      if (this.fullscreen.listId !== listId) return this.retarget(this.fullscreen, listId)
      this.fullscreen.win.close()
      return
    }
    const d = this.targetDisplay()
    const win = new BrowserWindow({
      ...d.bounds,
      show: false,
      frame: false,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      webPreferences: { preload: this.preload(), sandbox: true, contextIsolation: true },
    })
    this.trackTrusted(win)
    win.setBounds(d.bounds)
    win.once('ready-to-show', () => {
      win.setFullScreen(true)
      win.showInactive()
      this.refocusControl()
    })
    win.on('closed', () => {
      this.fullscreen = null
      this.emitStatus()
      this.refocusControl()
    })
    void win.loadURL(this.url(`/display?list=${listId}&output=fullscreen`))
    this.fullscreen = { win, listId }
    this.emitStatus()
  }

  private togglePresenter(listId: string): void {
    if (this.presenter) {
      if (this.presenter.listId !== listId) return this.retarget(this.presenter, listId)
      this.presenter.win.close()
      return
    }
    const wa = screen.getPrimaryDisplay().workArea
    const win = new BrowserWindow({
      width: 420,
      height: 230,
      x: wa.x + wa.width - 440,
      y: wa.y + 20,
      minWidth: 220,
      minHeight: 110,
      show: false,
      frame: false,
      resizable: true,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      backgroundColor: '#111111',
      webPreferences: { preload: this.preload(), sandbox: true, contextIsolation: true },
    })
    this.trackTrusted(win)
    win.setAlwaysOnTop(true, 'screen-saver')
    win.once('ready-to-show', () => win.showInactive())
    // The whole window is a drag region, and Windows sends no mouse events to drag regions,
    // so CSS :hover never fires. Track the cursor here and tell the page when it is over the window.
    // The page also asks for the current value when it (re)loads: see presenterHover().
    this.presenterOver = false
    const hoverTimer = setInterval(() => {
      if (win.isDestroyed()) return
      const now = cursorOver(win)
      if (now !== this.presenterOver) {
        this.presenterOver = now
        win.webContents.send('presenter:hover', now)
      }
    }, 120)
    win.on('closed', () => {
      clearInterval(hoverTimer)
      this.presenterOver = false
      this.presenter = null
      this.emitStatus()
    })
    void win.loadURL(this.url(`/presenter?list=${listId}`))
    this.presenter = { win, listId }
    this.emitStatus()
  }

  private togglePreview(listId: string): void {
    if (this.preview) {
      if (this.preview.listId !== listId) return this.retarget(this.preview, listId)
      this.preview.win.close()
      return
    }
    const win = new BrowserWindow({
      width: 480,
      height: 270,
      useContentSize: true,
      title: 'FreeCue preview',
      show: false,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      webPreferences: { preload: this.preload(), sandbox: true, contextIsolation: true },
    })
    this.trackTrusted(win)
    win.setAspectRatio(16 / 9)
    win.once('ready-to-show', () => win.showInactive())
    win.on('closed', () => {
      this.preview = null
      this.emitStatus()
    })
    void win.loadURL(this.url(`/display?list=${listId}&output=preview`))
    this.preview = { win, listId }
    this.emitStatus()
  }

  private ndiName(listName: string): string {
    return `FreeCue - ${listName}`
  }

  private async startNdi(listId: string): Promise<void> {
    if (!this.ndiAvail.available || this.ndi.has(listId)) return
    const list = this.engine.getList(listId)
    if (!list) return
    const out = new NdiOutput(listId, this.url(`/display?list=${listId}&output=ndi`), this.ndiName(list.name), this.log)
    out.alpha = list.style.ndiAlpha
    this.ndi.set(listId, out)
    this.emitStatus()
    try {
      await out.start()
    } catch (err) {
      this.log(`NDI start failed: ${(err as Error).message}`)
      this.ndi.delete(listId)
      await out.stop()
      this.ndiAvail = { available: true, reason: `Last start failed: ${(err as Error).message}` }
    }
    this.emitStatus()
  }

  private async stopNdi(listId: string): Promise<void> {
    const out = this.ndi.get(listId)
    if (!out) return
    this.ndi.delete(listId)
    await out.stop()
    this.emitStatus()
  }

  /** Whether the cursor is over the presenter window, asked by that window's page when it loads. */
  presenterHover(webContentsId: number): boolean {
    return !!this.presenter && this.presenter.win.webContents.id === webContentsId && this.presenterOver
  }

  /** Close the window that sent this request, if it is the fullscreen output. */
  closeSelf(webContentsId: number): void {
    if (this.fullscreen && this.fullscreen.win.webContents.id === webContentsId) this.fullscreen.win.close()
  }

  status(): OutputStatus {
    return {
      fullscreen: this.fullscreen?.listId ?? null,
      presenter: this.presenter?.listId ?? null,
      preview: this.preview?.listId ?? null,
      ndi: { available: this.ndiAvail.available, reason: this.ndiAvail.reason, lists: [...this.ndi.keys()] },
    }
  }

  emitStatus(): void {
    const st = this.status()
    this.engine.setOutputs({ fullscreen: st.fullscreen, presenter: st.presenter, preview: st.preview, ndi: st.ndi.lists })
    if (this.control && !this.control.isDestroyed()) this.control.webContents.send('outputs:status', st)
  }

  windowCount(): number {
    return BrowserWindow.getAllWindows().length
  }

  closeAll(): void {
    for (const b of [this.fullscreen, this.presenter, this.preview]) if (b && !b.win.isDestroyed()) b.win.close()
    for (const id of [...this.ndi.keys()]) void this.stopNdi(id)
  }
}

/** Is the cursor over this window? On Windows, compare in physical pixels: DIP coordinates are
 *  not continuous across monitors with different scaling. */
function cursorOver(win: BrowserWindow): boolean {
  let p: Electron.Point = screen.getCursorScreenPoint()
  let b: Electron.Rectangle = win.getBounds()
  if (process.platform === 'win32') {
    p = screen.dipToScreenPoint(p)
    b = screen.dipToScreenRect(win, b)
  }
  return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height
}

import { BrowserWindow } from 'electron'

/** Minimal surface of @stagetimerio/grandiose that we use. */
export interface GrandioseLike {
  send(opts: { name: string; clockVideo?: boolean; clockAudio?: boolean }): Promise<NdiSender>
  FOURCC_BGRA: number
  FOURCC_BGRX: number
  FORMAT_TYPE_PROGRESSIVE: number
}
export interface NdiSender {
  video(frame: NdiVideoFrame): Promise<void>
  connections(): number
  destroy(): Promise<void>
}
export interface NdiVideoFrame {
  xres: number
  yres: number
  frameRateN: number
  frameRateD: number
  fourCC: number
  pictureAspectRatio: number
  frameFormatType: number
  lineStrideBytes: number
  data: Buffer
}

export type Importer = () => Promise<GrandioseLike>

export const defaultImporter: Importer = async () => {
  const mod = (await import('@stagetimerio/grandiose')) as unknown as { default?: GrandioseLike } & GrandioseLike
  return mod.default ?? mod
}

export interface NdiAvailability {
  available: boolean
  reason?: string
}

let probeCache: Promise<{ lib: GrandioseLike | null; reason?: string }> | null = null

export function probeNdi(importer: Importer = defaultImporter): Promise<NdiAvailability> {
  if (!probeCache) {
    probeCache = importer()
      .then((lib) => (typeof lib.send === 'function' ? { lib } : { lib: null, reason: 'NDI library has no sender' }))
      .catch((err: Error) => ({ lib: null, reason: `NDI is unavailable: ${err.message.split('\n')[0]}` }))
  }
  return probeCache.then(({ lib, reason }) => ({ available: !!lib, reason }))
}

export function resetNdiProbe(): void {
  probeCache = null
}

export const NDI_FPS = 30

/** Map a BGRA bitmap from Chromium's offscreen renderer to an NDI video frame. */
export function toNdiFrame(
  lib: Pick<GrandioseLike, 'FOURCC_BGRA' | 'FOURCC_BGRX' | 'FORMAT_TYPE_PROGRESSIVE'>,
  bitmap: Buffer,
  size: { width: number; height: number },
  alpha: boolean,
): NdiVideoFrame {
  return {
    xres: size.width,
    yres: size.height,
    frameRateN: NDI_FPS,
    frameRateD: 1,
    fourCC: alpha ? lib.FOURCC_BGRA : lib.FOURCC_BGRX,
    pictureAspectRatio: size.width / size.height,
    frameFormatType: lib.FORMAT_TYPE_PROGRESSIVE,
    lineStrideBytes: size.width * 4,
    data: bitmap,
  }
}

/** One NDI stream: an offscreen window rendering the display route, pumped at a fixed frame rate. */
export class NdiOutput {
  private win: BrowserWindow | null = null
  private sender: NdiSender | null = null
  private latest: { data: Buffer; size: { width: number; height: number } } | null = null
  private pump: NodeJS.Timeout | null = null
  private keepAlive: NodeJS.Timeout | null = null
  private busy = false
  alpha = false

  constructor(
    readonly listId: string,
    private readonly url: string,
    readonly name: string,
    private readonly log: (msg: string) => void,
  ) {}

  get active(): boolean {
    return this.win != null
  }

  async start(importer: Importer = defaultImporter): Promise<void> {
    const lib = await importer()
    this.sender = await lib.send({ name: this.name, clockVideo: true })
    const win = new BrowserWindow({
      show: false,
      width: 1920,
      height: 1080,
      transparent: true,
      frame: false,
      useContentSize: true,
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true },
    })
    this.win = win
    win.webContents.setFrameRate(NDI_FPS)
    let checkedSize = false
    win.webContents.on('paint', (_e, _dirty, image) => {
      const size = image.getSize()
      if (!checkedSize) {
        checkedSize = true
        // HiDPI screens make offscreen bitmaps larger than the window; shrink the window so frames are 1920×1080.
        if (size.width !== 1920 && size.width > 0) {
          const f = size.width / 1920
          win.setContentSize(Math.round(1920 / f), Math.round(1080 / f))
        }
      }
      this.latest = { data: image.toBitmap(), size }
    })
    win.webContents.on('render-process-gone', () => win.webContents.reload())
    await win.loadURL(this.url)
    this.pump = setInterval(() => void this.sendLatest(lib), 1000 / NDI_FPS)
    // Offscreen windows only paint on change; force a repaint each second so receivers always get frames.
    this.keepAlive = setInterval(() => win.webContents.invalidate(), 1000)
    this.log(`NDI started: ${this.name}`)
  }

  private async sendLatest(lib: GrandioseLike): Promise<void> {
    if (this.busy || !this.sender || !this.latest) return
    this.busy = true
    try {
      await this.sender.video(toNdiFrame(lib, this.latest.data, this.latest.size, this.alpha))
    } catch (err) {
      this.log(`NDI frame failed: ${(err as Error).message}`)
    } finally {
      this.busy = false
    }
  }

  async stop(): Promise<void> {
    if (this.pump) clearInterval(this.pump)
    if (this.keepAlive) clearInterval(this.keepAlive)
    this.pump = this.keepAlive = null
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
    const s = this.sender
    this.sender = null
    if (s) await s.destroy().catch(() => {})
    this.log(`NDI stopped: ${this.name}`)
  }
}

import path from 'node:path'
import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import log from 'electron-log/main'
import { autoUpdater } from 'electron-updater'
import { Engine } from '../engine/engine'
import { createSaver, loadShow } from '../engine/store'
import { newToken } from '../server/auth'
import { startServer, type RunningServer } from '../server/server'
import { registerIpc } from './ipc'
import { IntegrationManager } from '../integrations/manager'
import type { OutputKind } from '../integrations/tcp/map'
import { OutputManager } from './windows'
import { Updater } from './updater'

log.initialize()
const say = (msg: string) => log.info(msg)
process.on('uncaughtException', (err) => log.error('uncaught', err))
process.on('unhandledRejection', (err) => log.error('unhandled rejection', err))

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let outputs: OutputManager | null = null
  app.on('second-instance', () => {
    const w = outputs?.control
    if (w) {
      if (w.isMinimized()) w.restore()
      w.focus()
    }
  })

  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null)
    const dataDir = app.getPath('userData')
    const show = loadShow(dataDir, say)
    const engine = new Engine({ initial: show })
    let persistWarned = false
    let warn: (msg: string) => void = () => {}
    const saver = createSaver(dataDir, {
      onError: (err) => {
        log.error('save failed', err)
        if (!persistWarned) {
          persistWarned = true
          warn(`FreeCue could not save the show: ${err.message}. Changes are kept in memory; free disk space or check permissions.`)
        }
      },
      onSaved: () => {
        persistWarned = false
      },
    })
    engine.on('changed', (s) => saver.save(s))
    const ticker = setInterval(() => engine.tick(), 100)

    const token = newToken()
    // outputs exist only once the server is up; integrations and the API toggle them through this
    const toggleOutput = (kind: OutputKind, listId: string) => outputs?.toggle(kind, listId)
    let server: RunningServer
    try {
      server = await startServer({
        engine,
        port: show.settings.port || 4410,
        webRoot: path.join(__dirname, '../web'),
        assetsDir: path.join(dataDir, 'assets'),
        token,
        log: say,
        version: app.getVersion(),
        onOutput: toggleOutput,
      })
    } catch (err) {
      dialog.showErrorBox(
        'FreeCue could not start',
        `No free network port was found near ${show.settings.port || 4410}.\n\n${(err as Error).message}`,
      )
      app.exit(1)
      return
    }
    engine.setBoundPort(server.port)
    warn = (msg) => server.io.emit('app:warning', msg)
    say(`server listening on ${server.port}`)

    const devUrl = process.env.ELECTRON_RENDERER_URL
    const baseUrl = () => (devUrl ? `${devUrl.replace(/\/$/, '')}/` : `http://127.0.0.1:${server.port}/`)
    outputs = new OutputManager(engine, baseUrl, say)
    outputs.confirmQuit = (win) =>
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['Quit', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Quit FreeCue?',
        message: 'A timer is running.',
        detail: 'Quitting stops every output. The running timer is saved and resumes when FreeCue starts again.',
      }) === 0

    // Our windows only ever show FreeCue's own pages: block navigation elsewhere (e.g. a dropped link or file),
    // and open new-window requests (share links, "open display") in the default browser.
    app.on('web-contents-created', (_e, wc) => {
      wc.on('will-navigate', (ev, url) => {
        if (!url.startsWith(baseUrl())) ev.preventDefault()
      })
      wc.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
        return { action: 'deny' }
      })
    })

    const integrations = new IntegrationManager({ engine, onOutput: toggleOutput, log: say, warn: (m) => warn(m) })
    void integrations.apply(engine.getShow().settings)

    const updater = createUpdater(outputs, say)
    registerIpc({ integrations, baseUrl, engine, outputs, token, port: () => server.port, version: app.getVersion(), log: say, updater })
    outputs.createControl(engine.activeList().id)
    updater.start()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) outputs?.createControl(engine.activeList().id)
    })

    app.on('before-quit', () => {
      updater.stop()
      clearInterval(ticker)
      saver.flush()
      void integrations.close()
      void server.close()
    })
  })

  app.on('window-all-closed', () => app.quit())
}

function createUpdater(outputs: OutputManager, say: (msg: string) => void): Updater {
  // dev, unpacked test builds (dist/win-unpacked) and FREECUE_NO_UPDATE never update themselves
  const enabled = app.isPackaged && !process.env.FREECUE_NO_UPDATE && !/[\\/]win-unpacked[\\/]/i.test(process.execPath)
  // autoUpdater is created on first access: only touch it when updating is on
  const updater = enabled ? autoUpdater : null
  if (updater) updater.logger = log
  return new Updater({
    updater: updater ?? {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      allowPrerelease: false,
      allowDowngrade: false,
      on: () => undefined,
      checkForUpdates: async () => undefined,
      downloadUpdate: async () => undefined,
      quitAndInstall: () => undefined,
    },
    current: app.getVersion(),
    enabled: !!updater,
    prefsFile: path.join(app.getPath('userData'), 'update.json'),
    log: say,
    send: (state) => {
      const w = outputs.control
      if (w && !w.isDestroyed()) w.webContents.send('update:status', state)
    },
    confirmInstall: async (version) => {
      const w = outputs.control
      const running = outputs.timerRunning()
      const opts = {
        type: (running ? 'warning' : 'question') as 'warning' | 'question',
        buttons: ['Restart and update', 'Cancel'],
        defaultId: running ? 1 : 0,
        cancelId: 1,
        title: 'Update FreeCue',
        message: running ? `A timer is running. Restart now to install FreeCue ${version}?` : `Restart now to install FreeCue ${version}?`,
        detail:
          'FreeCue and every output close while the update installs (usually under a minute), then FreeCue opens again.' +
          (running
            ? ' The running timer keeps counting. Reopen the fullscreen, presenter and NDI outputs when FreeCue is back; browser displays reconnect by themselves.'
            : ' Reopen your outputs when FreeCue is back.'),
      }
      // async: a sync dialog would freeze the engine, the server and every integration while it is open
      const res = w && !w.isDestroyed() ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
      return res.response === 0
    },
    allowQuit: (on) => {
      outputs.quitForUpdate = on
    },
  })
}

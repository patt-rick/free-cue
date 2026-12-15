// Headless FreeCue server for e2e tests and browser-only use: engine + web app, no Electron.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Engine } from '../src/engine/engine'
import { createSaver, loadShow } from '../src/engine/store'
import { startServer } from '../src/server/server'

const port = Number(process.env.PORT ?? 4490)
const dataDir = process.env.FREECUE_DATA ?? fs.mkdtempSync(path.join(os.tmpdir(), 'freecue-serve-'))
const engine = new Engine({ initial: loadShow(dataDir) })
const saver = createSaver(dataDir)
engine.on('changed', (s) => saver.save(s))
setInterval(() => engine.tick(), 100)

void startServer({
  engine,
  port,
  portTries: 1,
  webRoot: path.resolve('out/web'),
  assetsDir: path.join(dataDir, 'media'),
  token: process.env.FREECUE_TOKEN ?? 'e2e-token',
  host: process.env.HOST ?? '127.0.0.1',
}).then((server) => console.log(`FREECUE_READY http://127.0.0.1:${server.port}`))

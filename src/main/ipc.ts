import fs from 'node:fs'
import { BrowserWindow, dialog, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { Engine } from '../engine/engine'
import { formatHms } from '../shared/format'
import { ListFileSchema } from '../shared/protocol'
import type { OutputKind, OutputManager } from './windows'

export interface IpcDeps {
  integrations: { getStatus(): import('../shared/protocol').IntegrationStatus }
  /** origin + path the app's own pages are served from */
  baseUrl: () => string
  engine: Engine
  outputs: OutputManager
  token: string
  port: () => number
  version: string
  log: (msg: string) => void
  updater: import('./updater').Updater
}

const KINDS = new Set<OutputKind>(['fullscreen', 'presenter', 'preview', 'ndi'])

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

export function listToCsv(engine: Engine, listId: string): string {
  const l = engine.resolveList(listId)
  const header = ['Cue', 'Name', 'Type', 'Duration', 'End time', 'Alert 1', 'Alert 2', 'End action', 'Notes']
  const lines = l.rows.map((r) =>
    [
      r.cue,
      r.name,
      r.type,
      r.type === 'countdown' || r.type === 'countup' ? formatHms(r.durationMs) : '',
      r.endTime ?? '',
      r.alert1Ms != null ? formatHms(r.alert1Ms) : '',
      r.alert2Ms != null ? formatHms(r.alert2Ms) : '',
      r.endAction,
      r.notes,
    ]
      .map(csvCell)
      .join(','),
  )
  return [header.join(','), ...lines].join('\r\n') + '\r\n'
}

export function registerIpc(d: IpcDeps): void {
  const trusted = (e: IpcMainEvent | IpcMainInvokeEvent) => d.outputs.trusted.has(e.sender.id)
  const isControl = (e: IpcMainEvent | IpcMainInvokeEvent) => d.outputs.control?.webContents.id === e.sender.id
  const win = (e: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender) ?? undefined

  const ownPage = (e: IpcMainEvent) => (e.senderFrame?.url ?? '').startsWith(d.baseUrl())
  ipcMain.on('freecue:token', (e) => {
    e.returnValue = trusted(e) && ownPage(e) ? d.token : null
  })
  ipcMain.on('freecue:isControl', (e) => {
    e.returnValue = isControl(e)
  })

  ipcMain.handle('outputs:toggle', (e, kind: OutputKind, listId: string) => {
    if (!isControl(e) || !KINDS.has(kind) || typeof listId !== 'string') return
    d.outputs.toggle(kind, listId)
  })
  ipcMain.handle('outputs:status', (e) => (trusted(e) ? d.outputs.status() : null))
  ipcMain.handle('outputs:displays', (e) => (isControl(e) ? d.outputs.displays() : []))
  ipcMain.handle('outputs:setDisplay', (e, id: number | null) => {
    if (!isControl(e)) return
    d.engine.dispatch(null, { type: 'setSettings', patch: { fullscreenDisplayId: typeof id === 'number' ? id : null } })
  })
  ipcMain.handle('outputs:closeSelf', (e) => d.outputs.closeSelf(e.sender.id))
  ipcMain.handle('presenter:hover:get', (e) => d.outputs.presenterHover(e.sender.id))

  ipcMain.handle('file:exportList', async (e, listId: string) => {
    if (!isControl(e)) return { ok: false }
    const l = d.engine.resolveList(listId)
    const res = await dialog.showSaveDialog(win(e)!, {
      title: 'Export list',
      defaultPath: `${l.name}.freecue.json`,
      filters: [{ name: 'FreeCue list', extensions: ['json'] }],
    })
    if (res.canceled || !res.filePath) return { ok: false }
    const file = {
      version: 1,
      list: { name: l.name, rows: l.rows, autoSchedule: l.autoSchedule, scheduleStart: l.scheduleStart, style: l.style },
    }
    fs.writeFileSync(res.filePath, JSON.stringify(file, null, 2))
    return { ok: true }
  })

  ipcMain.handle('file:exportCsv', async (e, listId: string) => {
    if (!isControl(e)) return { ok: false }
    const l = d.engine.resolveList(listId)
    const res = await dialog.showSaveDialog(win(e)!, {
      title: 'Export CSV',
      defaultPath: `${l.name}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (res.canceled || !res.filePath) return { ok: false }
    fs.writeFileSync(res.filePath, '﻿' + listToCsv(d.engine, listId))
    return { ok: true }
  })

  ipcMain.handle('file:importList', async (e, listId: string) => {
    if (!isControl(e) || typeof listId !== 'string') return { ok: false }
    const res = await dialog.showOpenDialog(win(e)!, {
      title: 'Import list',
      properties: ['openFile'],
      filters: [{ name: 'FreeCue list', extensions: ['json'] }],
    })
    if (res.canceled || !res.filePaths[0]) return { ok: false }
    try {
      const parsed = ListFileSchema.safeParse(JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')))
      if (!parsed.success) return { ok: false, error: 'That file is not a FreeCue list.' }
      const result = d.engine.dispatch(listId, { type: 'importList', file: parsed.data })
      if (!result.ok) return { ok: false, error: result.error }
      return { ok: true, rows: parsed.data.list.rows.length }
    } catch (err) {
      return { ok: false, error: `Could not read the file: ${(err as Error).message}` }
    }
  })

  ipcMain.handle('integrations:status', (e) => (isControl(e) ? d.integrations.getStatus() : null))
  ipcMain.handle('file:saveText', async (e, name: string, text: string) => {
    if (!isControl(e) || typeof name !== 'string' || typeof text !== 'string') return { ok: false }
    const res = await dialog.showSaveDialog(win(e)!, { defaultPath: name.replace(/[\\/:*?"<>|]/g, '_') })
    if (res.canceled || !res.filePath) return { ok: false }
    fs.writeFileSync(res.filePath, text)
    return { ok: true }
  })

  ipcMain.handle('app:info', () => ({ version: d.version, port: d.port() }))

  ipcMain.handle('update:get', (e) => (isControl(e) ? d.updater.getState() : null))
  ipcMain.handle('update:check', (e) => (isControl(e) ? d.updater.check() : undefined))
  ipcMain.handle('update:download', (e) => (isControl(e) ? d.updater.download() : undefined))
  ipcMain.handle('update:install', (e) => (isControl(e) ? d.updater.install() : false))
  ipcMain.handle('update:setAuto', (e, on: unknown) => {
    if (isControl(e) && typeof on === 'boolean') d.updater.setAuto(on)
  })
}

/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron'

const token = ipcRenderer.sendSync('freecue:token') as string | null
const isControl = ipcRenderer.sendSync('freecue:isControl') as boolean

const api = {
  token,
  isControl,
  outputs: {
    toggle: (kind: string, listId: string) => ipcRenderer.invoke('outputs:toggle', kind, listId),
    status: () => ipcRenderer.invoke('outputs:status'),
    displays: () => ipcRenderer.invoke('outputs:displays'),
    setDisplay: (id: number | null) => ipcRenderer.invoke('outputs:setDisplay', id),
    closeSelf: () => ipcRenderer.invoke('outputs:closeSelf'),
    onStatus: (cb: (s: unknown) => void) => {
      const h = (_e: unknown, s: unknown) => cb(s)
      ipcRenderer.on('outputs:status', h)
      return () => ipcRenderer.removeListener('outputs:status', h)
    },
  },
  files: {
    exportList: (listId: string) => ipcRenderer.invoke('file:exportList', listId),
    exportCsv: (listId: string) => ipcRenderer.invoke('file:exportCsv', listId),
    importList: () => ipcRenderer.invoke('file:importList'),
  },
  info: () => ipcRenderer.invoke('app:info'),
}

contextBridge.exposeInMainWorld('freecue', api)

// Main-process warnings (e.g. the show could not be saved) surface as a DOM event for the page.
ipcRenderer.on('app:warning', (_e, msg: string) => {
  window.dispatchEvent(new CustomEvent('freecue:warning', { detail: String(msg) }))
})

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
    importList: (listId: string) => ipcRenderer.invoke('file:importList', listId),
    saveText: (name: string, text: string) => ipcRenderer.invoke('file:saveText', name, text),
  },
  info: () => ipcRenderer.invoke('app:info'),
  integrationsStatus: () => ipcRenderer.invoke('integrations:status'),
}

contextBridge.exposeInMainWorld('freecue', api)

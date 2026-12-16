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
  onPresenterHover: (cb: (over: boolean) => void) => {
    const h = (_e: unknown, over: unknown) => cb(over === true)
    ipcRenderer.on('presenter:hover', h)
    // a push may have been sent before this listener existed (load, retarget): ask for the current value
    void ipcRenderer.invoke('presenter:hover:get').then((over) => cb(over === true))
    return () => ipcRenderer.removeListener('presenter:hover', h)
  },
  info: () => ipcRenderer.invoke('app:info'),
  updates: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    setAuto: (on: boolean) => ipcRenderer.invoke('update:setAuto', on),
    onStatus: (cb: (s: unknown) => void) => {
      const h = (_e: unknown, s: unknown) => cb(s)
      ipcRenderer.on('update:status', h)
      return () => ipcRenderer.removeListener('update:status', h)
    },
  },
  integrationsStatus: () => ipcRenderer.invoke('integrations:status'),
}

contextBridge.exposeInMainWorld('freecue', api)

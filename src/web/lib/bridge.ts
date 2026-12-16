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
}

export interface FreecueBridge {
  token: string | null
  isControl: boolean
  outputs: {
    toggle(kind: 'fullscreen' | 'presenter' | 'preview' | 'ndi', listId: string): Promise<void>
    status(): Promise<OutputStatus | null>
    displays(): Promise<DisplayInfo[]>
    setDisplay(id: number | null): Promise<void>
    closeSelf(): Promise<void>
    onStatus(cb: (s: OutputStatus) => void): () => void
  }
  files: {
    exportList(listId: string): Promise<{ ok: boolean }>
    exportCsv(listId: string): Promise<{ ok: boolean }>
    importList(listId: string): Promise<{ ok: boolean; rows?: number; error?: string }>
    saveText(name: string, text: string): Promise<{ ok: boolean }>
  }
  /** presenter window only: the main process reports when the cursor is over the window */
  onPresenterHover?(cb: (over: boolean) => void): () => void
  info(): Promise<{ version: string; port: number }>
  /** desktop app only (absent in LAN browsers): the auto-updater; every call answers null outside the control window */
  updates?: {
    get(): Promise<import('../../shared/protocol').UpdateState | null>
    check(): Promise<void>
    download(): Promise<void>
    install(): Promise<boolean>
    setAuto(on: boolean): Promise<void>
    onStatus(cb: (s: import('../../shared/protocol').UpdateState) => void): () => void
  }
  integrationsStatus(): Promise<import('../../shared/protocol').IntegrationStatus | null>
}

declare global {
  interface Window {
    freecue?: FreecueBridge
  }
}

export const bridge = (): FreecueBridge | undefined => window.freecue

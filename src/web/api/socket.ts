import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import type { CmdResult, Command, DesktopSettings, HelloAck, PublicSettings } from '../../shared/protocol'
import type { CueEvent, ListSummary, LogEntry, PublicList, Role } from '../../shared/types'
import type { Report } from '../../engine/report'
import { bridge } from '../lib/bridge'
import { syncClock } from './clock'

export type ConnStatus = 'connecting' | 'ok' | 'pin' | 'locked' | 'offline'

export interface ShowApi {
  status: ConnStatus
  list: PublicList | null
  lists: ListSummary[]
  settings: PublicSettings | null
  desktop: boolean
  /** integration settings, desktop window only */
  desktopSettings: DesktopSettings | null
  send(cmd: Command, listId?: string | null): Promise<CmdResult>
  /** subscribe to cue events (start, alerts, zero…) for the current list */
  onEvent(cb: (e: CueEvent) => void): () => void
  fetchLog(): Promise<{ log: LogEntry[]; report: Report } | null>
  switchList(id: string): void
  submitPin(pin: string): void
}

const PIN_KEY = 'freecue.pin'

export function useShow(opts: { listId: string | null; role: Role }): ShowApi {
  const [status, setStatus] = useState<ConnStatus>('connecting')
  const [list, setList] = useState<PublicList | null>(null)
  const [lists, setLists] = useState<ListSummary[]>([])
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [desktop, setDesktop] = useState(false)
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings | null>(null)
  const eventSubs = useRef(new Set<(e: CueEvent) => void>())
  const sock = useRef<Socket | null>(null)
  const listIdRef = useRef<string | null>(opts.listId)
  const offlineTimer = useRef<number | null>(null)

  const applyAck = useCallback((ack: HelloAck) => {
    if (!ack.ok) {
      setStatus(ack.error === 'locked' ? 'locked' : ack.error === 'pin' ? 'pin' : 'offline')
      return
    }
    setStatus('ok')
    setDesktop(!!ack.desktop)
    if (ack.list) {
      setList(ack.list)
      listIdRef.current = ack.list.id
    }
    if (ack.lists) setLists(ack.lists)
    if (ack.settings) setSettings(ack.settings)
    if (ack.desktopSettings) setDesktopSettings(ack.desktopSettings)
  }, [])

  const hello = useCallback(() => {
    const s = sock.current
    if (!s) return
    const pin = sessionStorage.getItem(PIN_KEY) ?? undefined
    s.emit(
      'hello',
      { role: opts.role, listId: listIdRef.current, pin, token: bridge()?.token ?? undefined },
      (ack: HelloAck) => applyAck(ack),
    )
  }, [opts.role, applyAck])

  useEffect(() => {
    const s = io(location.origin, { transports: ['websocket'], reconnectionDelayMax: 2000 })
    sock.current = s
    const ping = (t0: number) =>
      new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), 2000)
        s.emit('clock', { t0 }, (r: { server: number }) => {
          clearTimeout(timer)
          resolve(r.server)
        })
      })
    let resync = 0
    s.on('connect', () => {
      if (offlineTimer.current) clearTimeout(offlineTimer.current)
      offlineTimer.current = null
      hello()
      void syncClock(ping)
      clearInterval(resync)
      resync = window.setInterval(() => void syncClock(ping), 30_000)
    })
    s.on('disconnect', (reason) => {
      // A server-side disconnect (e.g. after the PIN changed) is not retried by Socket.IO itself.
      if (reason === 'io server disconnect') {
        window.setTimeout(() => s.connect(), 300)
        return
      }
      offlineTimer.current = window.setTimeout(() => setStatus('offline'), 3000)
    })
    s.on('list:state', (l: PublicList) => {
      if (l.id === listIdRef.current) setList(l)
    })
    s.on('show:lists', (ls: ListSummary[]) => setLists(ls))
    s.on('desktop:settings', (ds: DesktopSettings) => setDesktopSettings(ds))
    s.on('list:event', (ev: CueEvent) => {
      if (ev.listId === listIdRef.current) eventSubs.current.forEach((cb) => cb(ev))
    })
    s.on('settings', (st: PublicSettings) => setSettings(st))
    s.on('list:moved', (m: { listId: string; list: PublicList }) => {
      listIdRef.current = m.listId
      setList(m.list)
    })
    s.on('auth:reset', () => sessionStorage.removeItem(PIN_KEY))
    s.on('app:warning', (msg: string) => window.dispatchEvent(new CustomEvent('freecue:warning', { detail: String(msg) })))
    return () => {
      clearInterval(resync)
      if (offlineTimer.current) clearTimeout(offlineTimer.current)
      s.disconnect()
    }
  }, [hello])

  const send = useCallback((cmd: Command, listId?: string | null): Promise<CmdResult> => {
    const s = sock.current
    if (!s || !s.connected) return Promise.resolve({ ok: false, error: 'offline' })
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 5000)
      s.emit('cmd', { listId: listId === undefined ? listIdRef.current : listId, cmd }, (r: CmdResult) => {
        clearTimeout(timer)
        resolve(r)
      })
    })
  }, [])

  const switchList = useCallback(
    (id: string) => {
      listIdRef.current = id
      sock.current?.emit('subscribe', { listId: id }, (ack: HelloAck) => applyAck(ack))
    },
    [applyAck],
  )

  const submitPin = useCallback(
    (pin: string) => {
      sessionStorage.setItem(PIN_KEY, pin)
      hello()
    },
    [hello],
  )

  const onEvent = useCallback((cb: (e: CueEvent) => void) => {
    eventSubs.current.add(cb)
    return () => {
      eventSubs.current.delete(cb)
    }
  }, [])

  const fetchLog = useCallback(
    () =>
      new Promise<{ log: LogEntry[]; report: Report } | null>((resolve) => {
        const s = sock.current
        if (!s?.connected) return resolve(null)
        s.emit('log:get', { listId: listIdRef.current }, (r: { ok: boolean; log: LogEntry[]; report: Report }) =>
          resolve(r?.ok ? { log: r.log, report: r.report } : null),
        )
      }),
    [],
  )

  return { status, list, lists, settings, desktop, desktopSettings, send, switchList, submitPin, onEvent, fetchLog }
}

export const ShowContext = createContext<ShowApi | null>(null)

export function useShowContext(): ShowApi {
  const v = useContext(ShowContext)
  if (!v) throw new Error('ShowContext missing')
  return v
}

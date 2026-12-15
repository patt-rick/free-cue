import type { Command } from '../../shared/protocol'
import { parseDuration } from '../../shared/format'
import { isPaused } from '../../shared/timing'
import type { ListState } from '../../shared/types'
import { findRowByCue } from '../osc/map'

export type OutputKind = 'fullscreen' | 'presenter' | 'preview' | 'ndi'

export type TcpAction =
  | { kind: 'cmd'; cmds: Command[] }
  | { kind: 'list'; listId: string }
  | { kind: 'output'; output: OutputKind }
  | { kind: 'subscribe'; on: boolean }
  | { kind: 'unknown' }

const MAX_LINE = 4096
const MAX_MS = 99 * 3_600_000
const clampMs = (ms: number) => Math.max(-MAX_MS, Math.min(MAX_MS, ms))

/** Split CueTimer's `$`-terminated ASCII commands out of a stream. Returns false on overflow (close the socket). */
export function createFramer(onCommand: (name: string, arg: string | null) => void) {
  let buf = ''
  return {
    push(chunk: string): boolean {
      buf += chunk
      let i: number
      while ((i = buf.indexOf('$')) >= 0) {
        const raw = buf.slice(0, i).replace(/[\r\n]/g, '').trim()
        buf = buf.slice(i + 1)
        if (!raw) continue
        const hash = raw.indexOf('#')
        onCommand(hash >= 0 ? raw.slice(0, hash) : raw, hash >= 0 ? raw.slice(hash + 1) : null)
      }
      if (buf.length > MAX_LINE) {
        buf = ''
        return false
      }
      return true
    },
  }
}

/**
 * CueTimer's legacy TCP commands (api_public_cuetimer tcp.md) mapped to FreeCue commands.
 * `lists` is the show's lists in order, `list` the active one.
 */
export function tcpToAction(name: string, arg: string | null, list: ListState, lists: { id: string }[]): TcpAction {
  const cmd = (...cmds: Command[]): TcpAction => ({ kind: 'cmd', cmds })
  const n = Number(arg)
  switch (name.toLowerCase()) {
    case 'firenext':
      return cmd({ type: 'start' })
    case 'cuenext':
      return cmd({ type: 'stop' })
    case 'cuecurrent': {
      const current = list.run?.rowId
      return current ? cmd({ type: 'stop' }, { type: 'setNext', rowId: current }) : { kind: 'cmd', cmds: [] }
    }
    case 'pause':
      return cmd(isPaused(list.run) ? { type: 'resume' } : { type: 'pause' })
    case 'restart':
      return cmd({ type: 'restart' })
    case 'blackout':
      return cmd({ type: 'toggleHidden' })
    case 'addminute':
      return cmd({ type: 'adjust', ms: 60_000 })
    case 'subminute':
      return cmd({ type: 'adjust', ms: -60_000 })
    case 'addxminutes':
      return Number.isFinite(n) && n > 0 ? cmd({ type: 'adjust', ms: clampMs(Math.round(n * 60_000)) }) : { kind: 'unknown' }
    case 'subxminutes':
      return Number.isFinite(n) && n > 0 ? cmd({ type: 'adjust', ms: clampMs(-Math.round(n * 60_000)) }) : { kind: 'unknown' }
    case 'addspeed':
      return cmd({ type: 'adjustSpeed', delta: 5 })
    case 'subspeed':
      return cmd({ type: 'adjustSpeed', delta: -5 })
    case 'message':
      return cmd({ type: 'showMessage', visible: !list.message.visible })
    case 'clock':
      return cmd({ type: 'toggleClock' })
    case 'movenextup':
      return cmd({ type: 'moveNext', dir: -1 })
    case 'movenextdown':
      return cmd({ type: 'moveNext', dir: 1 })
    case 'firetimerwithid': {
      const id = findRowByCue(list, arg ?? undefined)
      return id ? cmd({ type: 'start', rowId: id }) : { kind: 'unknown' }
    }
    case 'cuetimerwithid': {
      const id = findRowByCue(list, arg ?? undefined)
      return id ? cmd({ type: 'setNext', rowId: id }) : { kind: 'unknown' }
    }
    case 'setduration': {
      const ms = arg ? parseDuration(arg) : null
      const target = list.run?.rowId ?? list.nextRowId
      if (!ms || ms > MAX_MS || !target) return { kind: 'unknown' }
      return cmd({ type: 'updateRow', id: target, patch: { durationMs: ms } })
    }
    case 'select_list':
    case 'activatelistbyguid':
      return arg && lists.some((l) => l.id === arg) ? { kind: 'list', listId: arg } : { kind: 'unknown' }
    case 'activatenextlist':
    case 'activatepreviouslist': {
      const i = lists.findIndex((l) => l.id === list.id)
      const step = name.toLowerCase() === 'activatenextlist' ? 1 : -1
      const target = lists[(i + step + lists.length) % lists.length]
      return { kind: 'list', listId: target.id }
    }
    case 'fullscreen':
      return { kind: 'output', output: 'fullscreen' }
    case 'preview':
      return { kind: 'output', output: 'preview' }
    case 'presenter':
      return { kind: 'output', output: 'presenter' }
    case 'ndi':
      return { kind: 'output', output: 'ndi' }
    case 'subscribe':
      return { kind: 'subscribe', on: true }
    case 'unsubscribe':
      return { kind: 'subscribe', on: false }
    default:
      return { kind: 'unknown' }
  }
}

import type { Command } from '../../shared/protocol'
import { isPaused } from '../../shared/timing'
import type { ListState } from '../../shared/types'
import { numArg, strArg, type OscMessage } from './codec'

export interface MappedOsc {
  /** null = the active list */
  listId: string | null
  cmds: Command[]
}

const MAX_TEXT = 500
const MAX_MS = 99 * 3_600_000

/** Find a row by its Cue label first, then by id. */
export function findRowByCue(list: ListState | undefined, key: string | undefined): string | undefined {
  if (!list || !key) return undefined
  return (list.rows.find((r) => r.cue === key) ?? list.rows.find((r) => r.id === key))?.id
}

/**
 * Translate an OSC message into engine commands. Accepts CueTimer's /global/* and /timer/* addresses and
 * FreeCue's /freecue/* namespace (optionally /freecue/list/<id>/...). Unknown or malformed → null.
 * `resolveList(id)` returns the list a command will act on (for lookups by cue and toggles).
 */
export function oscToCommands(msg: OscMessage, resolveList: (id: string | null) => ListState | undefined): MappedOsc | null {
  let path = msg.address.toLowerCase().replace(/\/+$/, '')
  let listId: string | null = null
  const listMatch = /^\/freecue\/list\/([^/]+)(\/.*)$/i.exec(msg.address)
  if (listMatch) {
    listId = listMatch[1]
    path = '/freecue' + listMatch[2].toLowerCase()
  }
  const list = resolveList(listId)
  if (listId && !list) return null
  const one = (cmd: Command): MappedOsc => ({ listId, cmds: [cmd] })
  const pauseToggle = (): MappedOsc => one(list && isPaused(list.run) ? { type: 'resume' } : { type: 'pause' })
  const flag = (current: boolean | undefined, type: 'toggleHidden' | 'toggleClock'): MappedOsc | null => {
    const n = numArg(msg)
    if (n === undefined) return one({ type })
    const want = n !== 0
    return want === !!current ? { listId, cmds: [] } : one({ type })
  }

  switch (path) {
    // ---- CueTimer compatible ----
    case '/global/fire':
      return one({ type: 'start' })
    case '/global/cue':
      return one({ type: 'stop' })
    case '/global/pause':
      return pauseToggle()
    case '/global/restart':
      return one({ type: 'restart' })
    case '/timer/fire':
    case '/freecue/start/cue': {
      const id = findRowByCue(list, strArg(msg))
      return id ? one({ type: 'start', rowId: id }) : null
    }
    case '/timer/cue':
    case '/freecue/next/cue': {
      const id = findRowByCue(list, strArg(msg))
      return id ? one({ type: 'setNext', rowId: id }) : null
    }
    // ---- FreeCue ----
    case '/freecue/start':
      return one({ type: 'start' })
    case '/freecue/stop':
      return one({ type: 'stop' })
    case '/freecue/pause':
      return numArg(msg) === undefined ? pauseToggle() : one(numArg(msg) ? { type: 'pause' } : { type: 'resume' })
    case '/freecue/resume':
      return one({ type: 'resume' })
    case '/freecue/restart':
      return one({ type: 'restart' })
    case '/freecue/next':
      return one({ type: 'moveNext', dir: numArg(msg) === -1 ? -1 : 1 })
    case '/freecue/adjust': {
      const minutes = numArg(msg)
      if (minutes === undefined || minutes === 0 || !Number.isFinite(minutes)) return null
      return one({ type: 'adjust', ms: Math.max(-MAX_MS, Math.min(MAX_MS, Math.round(minutes * 60_000))) })
    }
    case '/freecue/speed': {
      const delta = numArg(msg)
      if (delta === undefined || delta === 0) return null
      return one({ type: 'adjustSpeed', delta: Math.max(-140, Math.min(140, Math.round(delta))) })
    }
    case '/freecue/hide':
      return flag(list?.hidden, 'toggleHidden')
    case '/freecue/clock':
      return flag(list?.clockMode, 'toggleClock')
    case '/freecue/message': {
      const text = strArg(msg)?.slice(0, MAX_TEXT).trim()
      return text ? one({ type: 'showMessageText', text }) : null
    }
    case '/freecue/message/show': {
      const n = numArg(msg)
      return one({ type: 'showMessage', visible: n === undefined ? !list?.message.visible : n !== 0 })
    }
    default:
      return null
  }
}

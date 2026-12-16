import { defaultStyle } from '../shared/defaults'
import { formatTimer } from '../shared/format'
import type { ListState, PublicList } from '../shared/types'
import { activeView, autoMessageOf } from '../shared/view'
import { isCountdownLike } from '../shared/timing'

export interface CompactState {
  list: { id: string; name: string }
  row: { id: string; cue: string; name: string; type: string } | null
  state: string
  phase: string
  display: string
  remainingMs: number | null
  elapsedMs: number
  speed: number
  hidden: boolean
  clock: boolean
  message: { text: string; visible: boolean }
  /** the running countdown's automatic message once it has reached its percent, else null */
  autoMessage: string | null
  next: { id: string; cue: string; name: string } | null
}

/** A small, stable view of a list for TCP/HTTP/Companion clients. */
export function compactState(list: ListState | PublicList, now: number): CompactState {
  const active = activeView(list, now)
  const { row, view } = active
  const running = !!list.run && row?.id === list.run.rowId
  const style = list.style ?? defaultStyle()
  const next = list.rows.find((r) => r.id === list.nextRowId) ?? null
  return {
    list: { id: list.id, name: list.name },
    row: running && row ? { id: row.id, cue: row.cue, name: row.name, type: row.type } : null,
    state: running ? view.state : 'idle',
    phase: running ? view.phase : 'idle',
    display: row
      ? formatTimer(view.displayMs, {
          hideLeadingZeros: style.hideLeadingZeros,
          alwaysShowHours: style.alwaysShowHours,
          roundUp: isCountdownLike(row) && view.displayMs >= 0,
        })
      : '0:00',
    remainingMs: running && view.remainingMs != null ? Math.round(view.remainingMs) : null,
    elapsedMs: running ? Math.round(view.elapsedMs) : 0,
    speed: list.run?.speed ?? 100,
    hidden: list.hidden,
    clock: list.clockMode,
    message: { text: list.message.text, visible: list.message.visible },
    autoMessage: autoMessageOf(active),
    next: next ? { id: next.id, cue: next.cue, name: next.name } : null,
  }
}

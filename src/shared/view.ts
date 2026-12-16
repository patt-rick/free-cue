import { formatTimer } from './format'
import { computeTimer, isCountdownLike, type TimerView } from './timing'
import type { DisplayStyle, PublicList, Row, TimerState } from './types'

export interface ActiveView {
  row: Row | null
  view: TimerView
  /** true when showing the cued row because nothing runs */
  cuedOnly: boolean
}

/**
 * The row the outputs should show and its timer view, with client-side prediction so a row that is
 * about to hold or hand over never flashes "+0:00" before the engine's tick arrives.
 */
export type ViewSource = Pick<PublicList, 'run' | 'rows' | 'nextRowId'>

export function activeView(list: ViewSource | null, now: number): ActiveView {
  if (!list) return { row: null, view: computeTimer(null, null, now), cuedOnly: false }
  const runRow = list.run ? list.rows.find((r) => r.id === list.run!.rowId) ?? null : null
  if (runRow && list.run) {
    const v = computeTimer(runRow, list.run, now)
    if (
      v.phase === 'running' &&
      v.remainingMs != null &&
      v.remainingMs < 0 &&
      v.remainingMs > -1500 &&
      (runRow.endAction === 'hold' || runRow.endAction === 'startNext' || runRow.endAction === 'stop')
    ) {
      const clamped: TimerView = {
        ...v,
        remainingMs: 0,
        displayMs: isCountdownLike(runRow) ? 0 : v.displayMs,
        state: runRow.alert2Ms != null ? 'alert2' : 'overtime',
      }
      return { row: runRow, view: clamped, cuedOnly: false }
    }
    return { row: runRow, view: v, cuedOnly: false }
  }
  const cued = list.rows.find((r) => r.id === list.nextRowId) ?? null
  return { row: cued, view: computeTimer(cued, null, now), cuedOnly: !!cued }
}

/**
 * A countdown row's automatic message, once the running row has used autoMessagePct of its time.
 * Derived from the timer so every output agrees without engine state; it stays up (through pause,
 * hold and overtime) until another row runs or the row stops.
 */
export function autoMessageOf(active: ActiveView): string | null {
  const { row, view, cuedOnly } = active
  if (!row || cuedOnly || row.type !== 'countdown' || row.autoMessagePct == null) return null
  const text = row.autoMessage?.trim()
  if (!text || view.phase === 'idle') return null
  return view.progress >= row.autoMessagePct / 100 ? text : null
}

export function timerText(row: Row | null, view: TimerView, style: DisplayStyle): string {
  if (!row) return formatTimer(0, { hideLeadingZeros: style.hideLeadingZeros, alwaysShowHours: style.alwaysShowHours })
  return formatTimer(view.displayMs, {
    alwaysShowHours: style.alwaysShowHours,
    hideLeadingZeros: style.hideLeadingZeros,
    roundUp: isCountdownLike(row) && view.displayMs >= 0,
  })
}

export function stateOf(view: TimerView): TimerState {
  return view.state
}

import type { Command, StylePatch } from '../shared/protocol'
import { defaultStyle, newId, newRow } from '../shared/defaults'
import { planSchedule } from '../shared/schedule'
import {
  computeTimer,
  isPaused,
  isRunnable,
  nextRunnable,
  rebaseSpeed,
  resolveEndTime,
  speedAdjustable,
} from '../shared/timing'
import type { DisplayStyle, ListState, LogEntry, LogType, Row, RowFields, Run } from '../shared/types'

export type ListCommand = Exclude<Command, { type: 'addList' | 'renameList' | 'removeList' | 'setSettings' | 'toggleOutput' }>

export interface ApplyResult {
  list: ListState
  error?: string
  id?: string
  /** log entries produced by this command (the engine appends them and emits events) */
  log?: LogEntry[]
}

export interface Ctx {
  now: number
  /** venue offset from UTC in minutes */
  offsetMin: number
}

const UNDO_CAP = 100
export const MAX_ROWS = 2000
const PRESET_CAP = 50
const HISTORY_CAP = 20

function findRow(list: ListState, id: string | null | undefined): Row | undefined {
  return id == null ? undefined : list.rows.find((r) => r.id === id)
}

export function logEntry(type: LogType, row: Row, t: number, extra: Partial<LogEntry> = {}): LogEntry {
  return { t, type, rowId: row.id, cue: row.cue, name: row.name, ...extra }
}

/** Make sure run.rowId and nextRowId point at existing, sensible rows; prune force-start memory. */
export function recomputeCue(list: ListState): ListState {
  let run = list.run
  if (run && !list.rows.some((r) => r.id === run!.rowId && isRunnable(r))) run = null
  let next = list.nextRowId
  const nextRow = findRow(list, next)
  const valid = nextRow && isRunnable(nextRow) && nextRow.id !== run?.rowId
  if (!valid) next = (run ? nextRunnable(list.rows, run.rowId) : nextRunnable(list.rows, null))?.id ?? null
  let forceFired = list.forceFired
  const ids = new Set(list.rows.map((r) => r.id))
  if (Object.keys(forceFired).some((k) => !ids.has(k))) {
    forceFired = Object.fromEntries(Object.entries(forceFired).filter(([k]) => ids.has(k)))
  }
  if (run === list.run && next === list.nextRowId && forceFired === list.forceFired) return list
  return { ...list, run, nextRowId: next, forceFired }
}

/**
 * After the rows change underneath a running timer (edit, undo, redo), keep the run consistent:
 * a changed type stops it (the row stays cued); a changed end time re-targets an End Time run.
 */
function reconcileRun(prevRows: Row[], list: ListState, ctx: Ctx): ListState {
  const run = list.run
  if (!run) return list
  const before = prevRows.find((r) => r.id === run.rowId)
  const now = list.rows.find((r) => r.id === run.rowId)
  if (!before || !now) return list
  if (now.type !== before.type) {
    return recomputeCue({ ...list, run: null, nextRowId: isRunnable(now) ? now.id : list.nextRowId })
  }
  if (now.type === 'endtime' && now.endTime !== before.endTime) {
    return { ...list, run: { ...run, scheduledEndAt: resolveEndTime(now.endTime ?? '00:00:00', run.startedAt, ctx.offsetMin) } }
  }
  return list
}

function startRun(row: Row, at: number, ctx: Ctx): Run {
  const run: Run = { rowId: row.id, startedAt: at, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0, runId: newId() }
  if (row.type === 'endtime') run.scheduledEndAt = resolveEndTime(row.endTime ?? '00:00:00', at, ctx.offsetMin)
  if (speedAdjustable(row) && row.speed && row.speed !== 100) {
    run.speed = row.speed
    run.baseMs = 0
  }
  return run
}

/** Real-time duration a row is planned to take. */
export function plannedDuration(row: Row, run: Run | null): number | null {
  if (row.type === 'countdown' || row.type === 'countup') return Math.round((row.durationMs * 100) / (row.speed || 100))
  if (row.type === 'endtime' && run?.scheduledEndAt != null) return run.scheduledEndAt - run.startedAt
  return null
}

/**
 * Start `row` at instant `at`, cueing the following runnable row.
 * Returns the new list and the log entries (a stop for an unfinished previous run, then the start).
 */
export function startRow(
  list: ListState,
  row: Row,
  at: number,
  ctx: Ctx,
  type: 'start' | 'forceStart' = 'start',
): { list: ListState; log: LogEntry[] } {
  const log: LogEntry[] = []
  const prev = list.run
  if (prev && !prev.ended) {
    const prevRow = findRow(list, prev.rowId)
    if (prevRow) log.push(logEntry('stop', prevRow, at))
  }
  const run = startRun(row, at, ctx)
  let plannedStartMs: number | null = null
  if (row.forceStart && row.startTime) plannedStartMs = resolveEndTime(row.startTime, at, ctx.offsetMin)
  else if (list.autoSchedule && list.scheduleStart) plannedStartMs = planSchedule(list.rows, list.scheduleStart, at, ctx.offsetMin)[row.id]?.start ?? null
  log.push(logEntry(type, row, at, { plannedStartMs, plannedDurationMs: plannedDuration(row, run) }))
  return { list: { ...list, run, nextRowId: nextRunnable(list.rows, row.id)?.id ?? null }, log }
}

function withEdit(list: ListState, rows: Row[], mergeUndo = false): ListState {
  const undo = mergeUndo ? list.undo : [...list.undo, list.rows].slice(-UNDO_CAP)
  return recomputeCue({ ...list, rows, undo, redo: [] })
}

export function mergeStyle(style: DisplayStyle, patch: StylePatch): DisplayStyle {
  const colors = { ...style.colors }
  if (patch.colors) {
    for (const [k, v] of Object.entries(patch.colors)) {
      const key = k as keyof DisplayStyle['colors']
      if (v) colors[key] = { ...colors[key], ...v }
    }
  }
  return {
    ...style,
    ...patch,
    colors,
    show: { ...style.show, ...(patch.show ?? {}) },
    size: { ...style.size, ...(patch.size ?? {}) },
    sounds: { ...style.sounds, ...(patch.sounds ?? {}) },
  } as DisplayStyle
}

export function sanitizeRow(row: Row): Row {
  // keep type-irrelevant fields consistent
  const r = { ...row }
  if (r.type !== 'endtime') r.endTime = null
  else if (!r.endTime) r.endTime = '00:00:00'
  if (!Number.isFinite(r.speed) || r.speed < 10 || r.speed > 150) r.speed = 100
  if (!speedAdjustable(r)) r.speed = 100
  if (r.forceStart && !r.startTime) r.forceStart = false
  if (!isRunnable(r)) r.forceStart = false
  if (r.type !== 'countdown') r.autoMessagePct = null
  if (typeof r.autoMessage !== 'string') r.autoMessage = ''
  if (r.autoMessagePct != null && !r.autoMessage.trim()) r.autoMessagePct = null
  return r
}

function rowFrom(fields: Partial<RowFields> & { type: Row['type'] }, ctx: Ctx): Row {
  const base = newRow(fields.type, { now: ctx.now, offsetMin: ctx.offsetMin })
  return sanitizeRow({ ...base, ...fields, id: base.id })
}

function pushHistory(history: string[], text: string): string[] {
  const t = text.trim()
  if (!t) return history
  return [t, ...history.filter((h) => h !== t)].slice(0, HISTORY_CAP)
}

export function applyCommand(list: ListState, cmd: ListCommand, ctx: Ctx): ApplyResult {
  const { now } = ctx
  const bump = (l: ListState, id?: string, log?: LogEntry[]): ApplyResult => ({ list: { ...l, rev: list.rev + 1 }, id, log })
  const fail = (error: string): ApplyResult => ({ list, error })
  const runRow = () => findRow(list, list.run?.rowId)

  switch (cmd.type) {
    case 'start': {
      let target: Row | undefined
      if (cmd.rowId) {
        target = findRow(list, cmd.rowId)
        if (!target) return fail('no row')
      } else {
        target = findRow(list, list.nextRowId)
        if (!target) {
          if (list.run) return fail('end of list')
          target = nextRunnable(list.rows, null) ?? undefined
        }
        if (!target) return fail('no row')
      }
      if (!isRunnable(target)) return fail('not runnable')
      const res = startRow(list, target, now, ctx)
      return bump(res.list, undefined, res.log)
    }
    case 'stop': {
      if (!list.run) return fail('not running')
      const row = runRow()
      const next = list.nextRowId ?? nextRunnable(list.rows, list.run.rowId)?.id ?? null
      const log = row && !list.run.ended ? [logEntry('stop', row, now)] : []
      return bump({ ...list, run: null, nextRowId: next }, undefined, log)
    }
    case 'pause': {
      const run = list.run
      if (!run || run.pausedAt != null) return fail('not running')
      const row = runRow()
      return bump({ ...list, run: { ...run, pausedAt: now } }, undefined, row ? [logEntry('pause', row, now)] : [])
    }
    case 'resume': {
      const run = list.run
      if (!run || !isPaused(run)) return fail('not paused')
      const gap = now - (run.pausedAt as number)
      // An End Time row targets a time of day, so its target does not move when paused.
      const r: Run = { ...run, pausedAt: null, accumulatedPauseMs: run.accumulatedPauseMs + gap }
      const row = runRow()
      return bump({ ...list, run: r }, undefined, row ? [logEntry('resume', row, now)] : [])
    }
    case 'restart': {
      const row = findRow(list, list.run?.rowId) ?? findRow(list, list.nextRowId)
      if (!row) return fail('no row')
      const res = startRow(list, row, now, ctx)
      return bump(res.list, undefined, res.log)
    }
    case 'setNext': {
      const row = findRow(list, cmd.rowId)
      if (!row) return fail('no row')
      if (!isRunnable(row)) return fail('not runnable')
      return bump({ ...list, nextRowId: row.id })
    }
    case 'moveNext': {
      const from = list.nextRowId ?? list.run?.rowId ?? null
      const idx = from == null ? (cmd.dir === 1 ? -1 : list.rows.length) : list.rows.findIndex((r) => r.id === from)
      for (let i = idx + cmd.dir; i >= 0 && i < list.rows.length; i += cmd.dir) {
        const r = list.rows[i]
        if (isRunnable(r) && r.id !== list.run?.rowId) return bump({ ...list, nextRowId: r.id })
      }
      return fail(cmd.dir === 1 ? 'end of list' : 'start of list')
    }
    case 'adjust': {
      const run = list.run
      if (!run) return fail('not running')
      const row = findRow(list, run.rowId)!
      if (row.type === 'stopwatch' || row.type === 'clock') return fail('not adjustable')
      let r: Run = { ...run, adjustMs: run.adjustMs - cmd.ms }
      if (r.ended) {
        // a held timer given more time continues from where it stopped
        const v = computeTimer(row, { ...r, ended: false }, run.pausedAt ?? now)
        if (v.remainingMs != null && v.remainingMs > 0) {
          r = { ...r, ended: false, pausedAt: null, startedAt: r.startedAt + (now - (run.pausedAt ?? now)) }
          if (r.scheduledEndAt != null) r.scheduledEndAt += now - (run.pausedAt ?? now)
        }
      }
      if (r.overtimeNotified) {
        const v = computeTimer(row, r, now)
        if (v.remainingMs != null && v.remainingMs > 0) r.overtimeNotified = false
      }
      return bump({ ...list, run: r }, undefined, [logEntry('adjust', row, now, { detail: String(cmd.ms) })])
    }
    case 'setSpeed':
    case 'adjustSpeed': {
      const run = list.run
      if (!run || run.ended) return fail('not running')
      const row = findRow(list, run.rowId)!
      if (!speedAdjustable(row)) return fail('not adjustable')
      const current = run.speed ?? 100
      const pct = Math.min(150, Math.max(10, cmd.type === 'setSpeed' ? cmd.percent : current + cmd.delta))
      if (pct === current) return fail('no change')
      return bump({ ...list, run: rebaseSpeed(run, now, pct) }, undefined, [logEntry('speed', row, now, { detail: String(pct) })])
    }
    case 'addRow': {
      if (list.rows.length >= MAX_ROWS) return fail('too many rows')
      const row = rowFrom({ ...(cmd.fields ?? {}), type: cmd.rowType }, ctx)
      const rows = [...list.rows]
      const idx = cmd.afterId ? rows.findIndex((r) => r.id === cmd.afterId) : -1
      if (idx >= 0) rows.splice(idx + 1, 0, row)
      else rows.push(row)
      return bump(withEdit(list, rows), row.id)
    }
    case 'appendRows': {
      const continuing = list.lastImportId === cmd.importId
      const keep = cmd.replace && !continuing ? [] : list.rows
      if (keep.length + cmd.rows.length > MAX_ROWS) return fail('too many rows')
      const rows = [...keep, ...cmd.rows.map((f) => rowFrom(f, ctx))]
      const l = withEdit(list, rows, continuing)
      return bump({ ...l, lastImportId: cmd.importId })
    }
    case 'updateRow': {
      const idx = list.rows.findIndex((r) => r.id === cmd.id)
      if (idx < 0) return fail('no row')
      const prev = list.rows[idx]
      const next = sanitizeRow({ ...prev, ...cmd.patch, id: prev.id })
      const rows = list.rows.map((r, i) => (i === idx ? next : r))
      let l = withEdit(list, rows)
      // a changed start time is a new occurrence for force start
      if (next.startTime !== prev.startTime && l.forceFired[next.id]) {
        const { [next.id]: _drop, ...rest } = l.forceFired
        l = { ...l, forceFired: rest }
      }
      return bump(reconcileRun(list.rows, l, ctx))
    }
    case 'deleteRows': {
      const ids = new Set(cmd.ids)
      const rows = list.rows.filter((r) => !ids.has(r.id))
      if (rows.length === list.rows.length) return fail('no row')
      return bump(withEdit(list, rows))
    }
    case 'moveRow': {
      const from = list.rows.findIndex((r) => r.id === cmd.id)
      if (from < 0) return fail('no row')
      const rows = [...list.rows]
      const [row] = rows.splice(from, 1)
      rows.splice(Math.min(cmd.toIndex, rows.length), 0, row)
      return bump(withEdit(list, rows))
    }
    case 'duplicateRow': {
      if (list.rows.length >= MAX_ROWS) return fail('too many rows')
      const idx = list.rows.findIndex((r) => r.id === cmd.id)
      if (idx < 0) return fail('no row')
      const copy = { ...list.rows[idx], id: newId() }
      const rows = [...list.rows]
      rows.splice(idx + 1, 0, copy)
      return bump(withEdit(list, rows), copy.id)
    }
    case 'setMessage':
      return bump({ ...list, message: { ...list.message, text: cmd.text } })
    case 'showMessage':
      return bump({
        ...list,
        message: { ...list.message, visible: cmd.visible },
        messageHistory: cmd.visible ? pushHistory(list.messageHistory, list.message.text) : list.messageHistory,
      })
    case 'showMessageText':
      return bump({
        ...list,
        message: { ...list.message, text: cmd.text, visible: true },
        messageHistory: pushHistory(list.messageHistory, cmd.text),
      })
    case 'addMessagePreset': {
      const t = cmd.text.trim()
      if (!t) return fail('empty message')
      if (list.messagePresets.includes(t)) return fail('preset exists')
      if (list.messagePresets.length >= PRESET_CAP) return fail('too many presets')
      return bump({ ...list, messagePresets: [...list.messagePresets, t] })
    }
    case 'removeMessagePreset': {
      if (cmd.index >= list.messagePresets.length) return fail('no preset')
      return bump({ ...list, messagePresets: list.messagePresets.filter((_, i) => i !== cmd.index) })
    }
    case 'setMessageMode':
      return bump({ ...list, message: { ...list.message, mode: cmd.mode } })
    case 'toggleHidden':
      return bump({ ...list, hidden: !list.hidden })
    case 'toggleClock':
      return bump({ ...list, clockMode: !list.clockMode })
    case 'setAutoSchedule':
      return bump({ ...list, autoSchedule: cmd.on })
    case 'setScheduleStart':
      return bump({ ...list, scheduleStart: cmd.time })
    case 'setStyle':
      return bump({ ...list, style: mergeStyle(list.style, cmd.patch) })
    case 'clearLog':
      return bump({ ...list, log: [] })
    case 'importList': {
      const f = cmd.file.list
      const rows = f.rows.map((r) => sanitizeRow({ ...r, id: newId() }))
      const l = recomputeCue({
        ...list,
        rows,
        run: null,
        nextRowId: null,
        autoSchedule: f.autoSchedule,
        scheduleStart: f.scheduleStart,
        style: f.style ? mergeStyle(defaultStyle(), f.style) : list.style,
        undo: [],
        redo: [],
        forceFired: {},
      })
      return bump(l)
    }
    case 'undo': {
      const prev = list.undo[list.undo.length - 1]
      if (!prev) return fail('nothing to undo')
      return bump(
        reconcileRun(list.rows, recomputeCue({ ...list, rows: prev, undo: list.undo.slice(0, -1), redo: [...list.redo, list.rows], lastImportId: null }), ctx),
      )
    }
    case 'redo': {
      const nxt = list.redo[list.redo.length - 1]
      if (!nxt) return fail('nothing to redo')
      return bump(
        reconcileRun(list.rows, recomputeCue({ ...list, rows: nxt, redo: list.redo.slice(0, -1), undo: [...list.undo, list.rows], lastImportId: null }), ctx),
      )
    }
  }
}

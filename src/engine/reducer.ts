import type { Command, StylePatch } from '../shared/protocol'
import { defaultStyle, newId, newRow } from '../shared/defaults'
import { computeTimer, isPaused, isRunnable, nextRunnable, resolveEndTime } from '../shared/timing'
import type { DisplayStyle, ListState, Row, Run } from '../shared/types'

export type ListCommand = Exclude<Command, { type: 'addList' | 'renameList' | 'removeList' | 'setSettings' }>

export interface ApplyResult {
  list: ListState
  error?: string
  id?: string
}

export interface Ctx {
  now: number
  /** venue offset from UTC in minutes */
  offsetMin: number
}

const UNDO_CAP = 100

function findRow(list: ListState, id: string | null | undefined): Row | undefined {
  return id == null ? undefined : list.rows.find((r) => r.id === id)
}

/** Make sure run.rowId and nextRowId point at existing, sensible rows. */
export function recomputeCue(list: ListState): ListState {
  let run = list.run
  if (run && !list.rows.some((r) => r.id === run!.rowId && isRunnable(r))) run = null
  let next = list.nextRowId
  const nextRow = findRow(list, next)
  const valid = nextRow && isRunnable(nextRow) && nextRow.id !== run?.rowId
  if (!valid) next = (run ? nextRunnable(list.rows, run.rowId) : nextRunnable(list.rows, null))?.id ?? null
  if (run === list.run && next === list.nextRowId) return list
  return { ...list, run, nextRowId: next }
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
  const run: Run = { rowId: row.id, startedAt: at, pausedAt: null, accumulatedPauseMs: 0, adjustMs: 0 }
  if (row.type === 'endtime') run.scheduledEndAt = resolveEndTime(row.endTime ?? '00:00:00', at, ctx.offsetMin)
  return run
}

/** Start `row` at instant `at`, cueing the following runnable row. */
export function startRow(list: ListState, row: Row, at: number, ctx: Ctx): ListState {
  return { ...list, run: startRun(row, at, ctx), nextRowId: nextRunnable(list.rows, row.id)?.id ?? null }
}

function withEdit(list: ListState, rows: Row[]): ListState {
  const undo = [...list.undo, list.rows].slice(-UNDO_CAP)
  return recomputeCue({ ...list, rows, undo, redo: [] })
}

function mergeStyle(style: DisplayStyle, patch: StylePatch): DisplayStyle {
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
  } as DisplayStyle
}

function sanitizeRow(row: Row): Row {
  // keep type-irrelevant fields consistent
  const r = { ...row }
  if (r.type !== 'endtime') r.endTime = null
  else if (!r.endTime) r.endTime = '00:00:00'
  return r
}

export function applyCommand(list: ListState, cmd: ListCommand, ctx: Ctx): ApplyResult {
  const { now } = ctx
  const bump = (l: ListState, id?: string): ApplyResult => ({ list: { ...l, rev: list.rev + 1 }, id })
  const fail = (error: string): ApplyResult => ({ list, error })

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
      return bump(startRow(list, target, now, ctx))
    }
    case 'stop': {
      if (!list.run) return fail('not running')
      const next = list.nextRowId ?? nextRunnable(list.rows, list.run.rowId)?.id ?? null
      return bump({ ...list, run: null, nextRowId: next })
    }
    case 'pause': {
      const run = list.run
      if (!run || run.pausedAt != null) return fail('not running')
      return bump({ ...list, run: { ...run, pausedAt: now } })
    }
    case 'resume': {
      const run = list.run
      if (!run || !isPaused(run)) return fail('not paused')
      const gap = now - (run.pausedAt as number)
      // An End Time row targets a time of day, so its target does not move when paused.
      const r: Run = { ...run, pausedAt: null, accumulatedPauseMs: run.accumulatedPauseMs + gap }
      return bump({ ...list, run: r })
    }
    case 'restart': {
      const row = findRow(list, list.run?.rowId) ?? findRow(list, list.nextRowId)
      if (!row) return fail('no row')
      return bump(startRow(list, row, now, ctx))
    }
    case 'setNext': {
      const row = findRow(list, cmd.rowId)
      if (!row) return fail('no row')
      if (!isRunnable(row)) return fail('not runnable')
      return bump({ ...list, nextRowId: row.id })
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
      return bump({ ...list, run: r })
    }
    case 'addRow': {
      const base = newRow(cmd.rowType, { now, offsetMin: ctx.offsetMin })
      const row = sanitizeRow({ ...base, ...(cmd.fields ?? {}), type: cmd.rowType, id: base.id })
      const rows = [...list.rows]
      const idx = cmd.afterId ? rows.findIndex((r) => r.id === cmd.afterId) : -1
      if (idx >= 0) rows.splice(idx + 1, 0, row)
      else rows.push(row)
      return bump(withEdit(list, rows), row.id)
    }
    case 'updateRow': {
      const idx = list.rows.findIndex((r) => r.id === cmd.id)
      if (idx < 0) return fail('no row')
      const prev = list.rows[idx]
      const next = sanitizeRow({ ...prev, ...cmd.patch, id: prev.id })
      const rows = list.rows.map((r, i) => (i === idx ? next : r))
      return bump(reconcileRun(list.rows, withEdit(list, rows), ctx))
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
      return bump({ ...list, message: { ...list.message, visible: cmd.visible } })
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
      })
      return bump(l)
    }
    case 'undo': {
      const prev = list.undo[list.undo.length - 1]
      if (!prev) return fail('nothing to undo')
      return bump(reconcileRun(list.rows, recomputeCue({ ...list, rows: prev, undo: list.undo.slice(0, -1), redo: [...list.redo, list.rows] }), ctx))
    }
    case 'redo': {
      const nxt = list.redo[list.redo.length - 1]
      if (!nxt) return fail('nothing to redo')
      return bump(reconcileRun(list.rows, recomputeCue({ ...list, rows: nxt, redo: list.redo.slice(0, -1), undo: [...list.undo, list.rows] }), ctx))
    }
  }
}

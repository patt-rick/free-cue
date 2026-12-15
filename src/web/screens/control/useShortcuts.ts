import { useEffect, useRef } from 'react'
import type { CmdResult, Command } from '../../../shared/protocol'
import { isPaused } from '../../../shared/timing'
import { ROW_TYPES, type PublicList, type RowType } from '../../../shared/types'

export interface ShortcutDeps {
  enabled: boolean
  list: PublicList | null
  selected: string[]
  setSelected(ids: string[]): void
  send(cmd: Command): Promise<CmdResult>
  addRow(t: RowType): void
  editRow(id: string): void
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}

/** Map a key event to an action; exported for tests. */
export function handleShortcut(e: KeyboardEvent, d: ShortcutDeps): boolean {
  if (!d.enabled || isTyping(e.target)) return false
  // any open dialog, menu or context menu owns the keyboard
  if (typeof document !== 'undefined' && document.querySelector('.fc-overlay, .fc-menu-pop')) return false
  const { list, selected, send } = d
  // holding a key must never fire GO (or add rows) repeatedly
  if (e.repeat && (e.key === ' ' || e.key === 'Enter' || e.key === 'Delete' || e.altKey || e.ctrlKey || e.metaKey)) return true
  if (!list) return false
  const ctrl = e.ctrlKey || e.metaKey
  const k = e.key

  if (k === ' ' && !ctrl && !e.altKey) {
    if (e.shiftKey) {
      if (isPaused(list.run)) void send({ type: 'resume' })
      else if (list.run && !list.run.ended) void send({ type: 'pause' })
    } else void send(isPaused(list.run) ? { type: 'resume' } : { type: 'start' })
    return true
  }
  if (e.altKey && !ctrl && (k === 'r' || k === 'R')) {
    void send({ type: 'restart' })
    return true
  }
  if (ctrl && k === 'Enter') {
    void send({ type: 'stop' })
    return true
  }
  if (ctrl && (k === 'b' || k === 'B')) {
    void send({ type: 'toggleHidden' })
    return true
  }
  if (ctrl && (k === 'z' || k === 'Z')) {
    void send({ type: e.shiftKey ? 'redo' : 'undo' })
    return true
  }
  if (ctrl && (k === 'y' || k === 'Y')) {
    void send({ type: 'redo' })
    return true
  }
  if (ctrl && (k === 'a' || k === 'A')) {
    d.setSelected(list.rows.map((r) => r.id))
    return true
  }
  if (k === 'Delete' && selected.length) {
    void send({ type: 'deleteRows', ids: selected })
    return true
  }
  if (e.altKey && /^[1-7]$/.test(e.code.replace('Digit', ''))) {
    d.addRow(ROW_TYPES[Number(e.code.replace('Digit', '')) - 1])
    return true
  }
  if ((k === 'F2' || k === 'Enter') && selected.length) {
    d.editRow(selected[selected.length - 1])
    return true
  }
  if ((k === 'ArrowDown' || k === 'ArrowUp') && list.rows.length) {
    const cur = list.rows.findIndex((r) => r.id === selected[selected.length - 1])
    const next = k === 'ArrowDown' ? Math.min(list.rows.length - 1, cur + 1) : Math.max(0, cur < 0 ? 0 : cur - 1)
    d.setSelected([list.rows[next].id])
    return true
  }
  if (k === 'Escape' && selected.length) {
    d.setSelected([])
    return true
  }
  return false
}

export function useShortcuts(deps: ShortcutDeps): void {
  const ref = useRef(deps)
  ref.current = deps
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (handleShortcut(e, ref.current)) e.preventDefault()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
}

import { EventEmitter } from 'node:events'
import type { CmdResult, Command, PublicSettings } from '../shared/protocol'
import { SHOW_COMMANDS } from '../shared/protocol'
import { newList } from '../shared/defaults'
import type { ListState, ListSummary, PublicList, ShowState } from '../shared/types'
import { tickList } from './endActions'
import { applyCommand, type ListCommand } from './reducer'

export interface EngineOptions {
  initial: ShowState
  now?: () => number
  /** venue offset from UTC in minutes; defaults to this machine's zone */
  offsetMin?: () => number
}

export interface EngineEvents {
  list: [PublicList]
  lists: [ListSummary[]]
  settings: [PublicSettings]
  changed: [ShowState]
  listRemoved: [{ removedId: string; fallbackId: string }]
}

export function toPublic(list: ListState): PublicList {
  const { undo, redo, ...rest } = list
  return { ...rest, canUndo: undo.length > 0, canRedo: redo.length > 0 }
}

export class Engine extends EventEmitter<EngineEvents> {
  private show: ShowState
  private readonly now: () => number
  private readonly offset: () => number

  constructor(opts: EngineOptions) {
    super()
    this.show = opts.initial
    this.now = opts.now ?? Date.now
    this.offset = opts.offsetMin ?? (() => -new Date().getTimezoneOffset())
  }

  getShow(): ShowState {
    return this.show
  }

  getList(id: string | null | undefined): ListState | undefined {
    return this.show.lists.find((l) => l.id === id)
  }

  /** The requested list, or the first one. */
  resolveList(id: string | null | undefined): ListState {
    return this.getList(id) ?? this.show.lists[0]
  }

  publicList(id: string | null | undefined): PublicList {
    return toPublic(this.resolveList(id))
  }

  lists(): ListSummary[] {
    return this.show.lists.map((l) => ({ id: l.id, name: l.name }))
  }

  publicSettings(): PublicSettings {
    const s = this.show.settings
    return {
      port: this.boundPort ?? s.port,
      configuredPort: s.port,
      pinSet: s.controlPin != null,
      fullscreenDisplayId: s.fullscreenDisplayId,
      serverUtcOffsetMin: this.offset(),
    }
  }

  offsetMin(): number {
    return this.offset()
  }

  /** Record the port actually bound (the configured one may have been busy). Does not change the saved preference. */
  setBoundPort(port: number): void {
    this.boundPort = port
    this.emit('settings', this.publicSettings())
  }
  private boundPort: number | null = null

  dispatch(listId: string | null, cmd: Command): CmdResult {
    if (SHOW_COMMANDS.has(cmd.type)) return this.dispatchShow(cmd)
    const list = this.getList(listId) ?? (listId == null ? this.show.lists[0] : undefined)
    if (!list) return { ok: false, error: 'no list' }
    const res = applyCommand(list, cmd as ListCommand, { now: this.now(), offsetMin: this.offset() })
    if (res.error) return { ok: false, error: res.error }
    this.replaceList(res.list)
    return { ok: true, id: res.id }
  }

  private dispatchShow(cmd: Command): CmdResult {
    switch (cmd.type) {
      case 'addList': {
        const l = newList(cmd.name)
        this.show = { ...this.show, lists: [...this.show.lists, l] }
        this.emit('lists', this.lists())
        this.emit('changed', this.show)
        return { ok: true, id: l.id }
      }
      case 'renameList': {
        const l = this.getList(cmd.listId)
        if (!l) return { ok: false, error: 'no list' }
        this.replaceList({ ...l, name: cmd.name, rev: l.rev + 1 })
        this.emit('lists', this.lists())
        return { ok: true }
      }
      case 'removeList': {
        if (this.show.lists.length <= 1) return { ok: false, error: 'last list' }
        if (!this.getList(cmd.listId)) return { ok: false, error: 'no list' }
        this.show = { ...this.show, lists: this.show.lists.filter((l) => l.id !== cmd.listId) }
        this.emit('lists', this.lists())
        this.emit('listRemoved', { removedId: cmd.listId, fallbackId: this.show.lists[0].id })
        this.emit('changed', this.show)
        return { ok: true }
      }
      case 'setSettings': {
        this.show = { ...this.show, settings: { ...this.show.settings, ...cmd.patch } }
        this.emit('settings', this.publicSettings())
        this.emit('changed', this.show)
        return { ok: true }
      }
      default:
        return { ok: false, error: 'unknown command' }
    }
  }

  tick(): void {
    const ctx = { now: this.now(), offsetMin: this.offset() }
    for (const l of this.show.lists) {
      const next = tickList(l, ctx)
      if (next !== l) this.replaceList(next)
    }
  }

  private replaceList(list: ListState): void {
    this.show = { ...this.show, lists: this.show.lists.map((l) => (l.id === list.id ? list : l)) }
    this.emit('list', toPublic(list))
    this.emit('changed', this.show)
  }
}

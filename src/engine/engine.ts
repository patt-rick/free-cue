import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { CmdResult, Command, DesktopSettings, PublicSettings } from '../shared/protocol'
import { CommandSchema, SHOW_COMMANDS } from '../shared/protocol'
import { newList } from '../shared/defaults'
import { computeTimer } from '../shared/timing'
import type {
  AppSettings,
  CueEvent,
  CueEventType,
  ListState,
  ListSummary,
  LogEntry,
  OutputsState,
  PublicList,
  ShowState,
  TimerState,
} from '../shared/types'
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
  /** full settings for main-process consumers (integrations); never sent to remote clients */
  settingsFull: [AppSettings]
  changed: [ShowState]
  listRemoved: [{ removedId: string; fallbackId: string }]
  event: [CueEvent]
}

export const LOG_CAP = 2000

export function toPublic(list: ListState): PublicList {
  const { undo, redo, log, forceFired: _f, lastImportId: _i, ...rest } = list
  return { ...rest, canUndo: undo.length > 0, canRedo: redo.length > 0, logSize: log.length }
}

const LOG_TO_EVENT: Partial<Record<LogEntry['type'], CueEventType>> = {
  start: 'start',
  forceStart: 'start',
  stop: 'stop',
  pause: 'pause',
  resume: 'resume',
}

interface Watch {
  runKey: string
  /** highest alert announced for this run: 0 none, 1 alert1, 2 alert2 */
  alerted: 0 | 1 | 2
  zero: boolean
  overtime: boolean
}

const alertLevel = (s: TimerState): 0 | 1 | 2 => (s === 'alert2' ? 2 : s === 'alert1' ? 1 : 0)

export class Engine extends EventEmitter<EngineEvents> {
  private show: ShowState
  private readonly now: () => number
  private readonly offset: () => number
  private boundPort: number | null = null
  private outputs: OutputsState = { fullscreen: null, presenter: null, preview: null, ndi: [] }
  private watch = new Map<string, Watch>()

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

  /** The list integrations act on: the desktop's current tab, else the first list. */
  activeList(): ListState {
    return this.resolveList(this.show.settings.activeListId)
  }

  publicList(id: string | null | undefined): PublicList {
    return toPublic(this.resolveList(id))
  }

  getLog(id: string | null | undefined): LogEntry[] {
    return this.resolveList(id).log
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
      activeListId: this.activeList().id,
      outputs: this.outputs,
    }
  }

  desktopSettings(): DesktopSettings {
    const { controlPin, osc, tcp, api } = this.show.settings
    return { controlPin, osc, tcp, api }
  }

  offsetMin(): number {
    return this.offset()
  }

  /** Record the port actually bound (the configured one may have been busy). Does not change the saved preference. */
  setBoundPort(port: number): void {
    this.boundPort = port
    this.emit('settings', this.publicSettings())
  }

  boundPortNumber(): number {
    return this.boundPort ?? this.show.settings.port
  }

  /** Main reports which outputs are open, so remote clients (e.g. Companion) can show it. */
  setOutputs(o: OutputsState): void {
    this.outputs = o
    this.emit('settings', this.publicSettings())
  }

  dispatch(listId: string | null, raw: Command): CmdResult {
    // Every caller (sockets, HTTP, OSC, TCP) goes through the schema, so nothing out of range is ever stored.
    const parsed = CommandSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'invalid command' }
    const cmd = parsed.data
    if (SHOW_COMMANDS.has(cmd.type)) return this.dispatchShow(cmd)
    const list = this.getList(listId) ?? (listId == null ? this.activeList() : undefined)
    if (!list) return { ok: false, error: 'no list' }
    const now = this.now()
    const res = applyCommand(list, cmd as ListCommand, { now, offsetMin: this.offset() })
    if (res.error) return { ok: false, error: res.error }
    this.replaceList(this.withLog(res.list, res.log, list))
    return { ok: true, id: res.id }
  }

  private withLog(list: ListState, log: LogEntry[] | undefined, before?: ListState): ListState {
    if (!log?.length) return list
    for (const e of log) {
      const type = LOG_TO_EVENT[e.type]
      // a stop clears the run, so its time left comes from the list as it was
      if (type) this.emitCue(type === 'stop' && before ? before : list, type, e.rowId, e.t)
    }
    const merged = [...list.log, ...log]
    return { ...list, log: merged.length > LOG_CAP ? merged.slice(merged.length - LOG_CAP) : merged }
  }

  private emitCue(list: ListState, type: CueEventType, rowId: string, t: number): void {
    const row = list.rows.find((r) => r.id === rowId)
    if (!row) return
    const v = computeTimer(row, list.run?.rowId === rowId ? list.run : null, t)
    this.emit('event', { listId: list.id, type, t, rowId, cue: row.cue, name: row.name, remainingMs: v.remainingMs })
  }

  private mergeSettings(patch: Extract<Command, { type: 'setSettings' }>['patch']): AppSettings {
    const s = this.show.settings
    const { osc, tcp, api, ...flat } = patch
    const next: AppSettings = { ...s, ...flat }
    if (osc) next.osc = { ...s.osc, ...osc, events: { ...s.osc.events, ...(osc.events ?? {}) } } as AppSettings['osc']
    if (tcp) next.tcp = { ...s.tcp, ...tcp }
    if (api) {
      const enabled = api.enabled ?? s.api.enabled
      let key = s.api.key
      if (api.regenerate || (enabled && !key)) key = crypto.randomBytes(16).toString('hex')
      next.api = { enabled, key }
    }
    return next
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
        const wasActive = this.show.settings.activeListId === cmd.listId
        this.show = {
          ...this.show,
          lists: this.show.lists.filter((l) => l.id !== cmd.listId),
          settings: wasActive ? { ...this.show.settings, activeListId: null } : this.show.settings,
        }
        this.watch.delete(cmd.listId)
        this.emit('lists', this.lists())
        this.emit('listRemoved', { removedId: cmd.listId, fallbackId: this.show.lists[0].id })
        if (wasActive) this.emit('settings', this.publicSettings())
        this.emit('changed', this.show)
        return { ok: true }
      }
      case 'setSettings': {
        if (cmd.patch.activeListId && !this.getList(cmd.patch.activeListId)) return { ok: false, error: 'no list' }
        this.show = { ...this.show, settings: this.mergeSettings(cmd.patch) }
        this.emit('settings', this.publicSettings())
        this.emit('settingsFull', this.show.settings)
        this.emit('changed', this.show)
        return { ok: true }
      }
      case 'toggleOutput':
        // handled in the main process (it owns the windows)
        return { ok: false, error: 'not here' }
      default:
        return { ok: false, error: 'unknown command' }
    }
  }

  tick(): void {
    const ctx = { now: this.now(), offsetMin: this.offset() }
    for (const l of this.show.lists) {
      this.detect(l, ctx.now)
      const res = tickList(l, ctx)
      if (res.list !== l) this.replaceList(this.withLog(res.list, res.log))
    }
  }

  /** Alert / zero / overtime crossings for integrations and sound cues, computed before end actions apply. */
  private detect(list: ListState, now: number): void {
    const run = list.run
    if (!run) {
      this.watch.delete(list.id)
      return
    }
    const row = list.rows.find((r) => r.id === run.rowId)
    if (!row) return
    // runId survives speed changes (which move startedAt); older runs fall back to row + start
    const key = run.runId ?? `${run.rowId}:${run.startedAt}`
    let w = this.watch.get(list.id)
    const v = computeTimer(row, run, now)
    if (!w || w.runKey !== key) {
      // a new run: remember where it is without firing for states it starts in
      const past = v.remainingMs != null && v.remainingMs <= 0
      w = { runKey: key, alerted: alertLevel(v.state), zero: past, overtime: past && (v.remainingMs ?? 0) <= -1000 }
      this.watch.set(list.id, w)
      return
    }
    if (v.phase === 'running') {
      const level = alertLevel(v.state)
      // time added back above a threshold re-arms it; pausing does not
      if (v.state === 'normal') w.alerted = 0
      else if (level > 0 && level < w.alerted) w.alerted = level
      if (level > w.alerted) {
        w.alerted = level
        this.emitCue(list, level === 2 ? 'alert2' : 'alert1', row.id, now)
      }
      if (v.remainingMs != null && v.remainingMs > 0 && w.zero && !run.ended) {
        w.zero = false
        w.overtime = false
      }
    }
    if (!w.zero && v.remainingMs != null && v.remainingMs <= 0 && v.phase !== 'paused') {
      w.zero = true
      this.emit('event', { listId: list.id, type: 'zero', t: now, rowId: row.id, cue: row.cue, name: row.name, remainingMs: 0 })
    }
    if (w.zero && !w.overtime && row.endAction === 'overtime' && v.remainingMs != null && v.remainingMs <= -1000) {
      w.overtime = true
      this.emitCue(list, 'overtime', row.id, now)
    }
  }

  private replaceList(list: ListState): void {
    this.show = { ...this.show, lists: this.show.lists.map((l) => (l.id === list.id ? list : l)) }
    this.emit('list', toPublic(list))
    this.emit('changed', this.show)
  }
}

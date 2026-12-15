import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { defaultSettings, defaultStyle, newShow } from '../shared/defaults'
import { DisplayStyleSchema, StoredRowSchema } from '../shared/protocol'
import type { ShowState } from '../shared/types'

const RunSchema = z.object({
  rowId: z.string(),
  startedAt: z.number(),
  pausedAt: z.number().nullable(),
  accumulatedPauseMs: z.number(),
  adjustMs: z.number(),
  scheduledEndAt: z.number().optional(),
  ended: z.boolean().optional(),
  overtimeNotified: z.boolean().optional(),
  speed: z.number().optional(),
  baseMs: z.number().optional(),
  runId: z.string().optional(),
})

const LogEntrySchema = z.object({
  t: z.number(),
  type: z.enum(['start', 'stop', 'pause', 'resume', 'end', 'adjust', 'speed', 'forceStart']),
  rowId: z.string(),
  cue: z.string(),
  name: z.string(),
  detail: z.string().optional(),
  plannedStartMs: z.number().nullable().optional(),
  plannedDurationMs: z.number().nullable().optional(),
})

const StoredListSchema = z.object({
  id: z.string(),
  name: z.string(),
  rows: z.array(StoredRowSchema),
  autoSchedule: z.boolean(),
  scheduleStart: z.string().nullable(),
  nextRowId: z.string().nullable(),
  run: RunSchema.nullable(),
  message: z.object({ text: z.string(), visible: z.boolean(), mode: z.enum(['bar', 'full']) }),
  hidden: z.boolean(),
  clockMode: z.boolean(),
  style: DisplayStyleSchema.partial(),
  rev: z.number(),
  forceFired: z.record(z.string(), z.string()).default({}),
  messagePresets: z.array(z.string()).default([]),
  messageHistory: z.array(z.string()).default([]),
  log: z.array(LogEntrySchema).default([]),
})

const ShowFileSchema = z.object({
  version: z.literal(1),
  show: z.object({
    lists: z.array(StoredListSchema).min(1),
    settings: z
      .object({
        port: z.number().int(),
        controlPin: z.string().regex(/^\d{4}$/).nullable(),
        fullscreenDisplayId: z.number().int().nullable(),
        activeListId: z.string().nullable(),
        osc: z.record(z.string(), z.unknown()),
        tcp: z.record(z.string(), z.unknown()),
        api: z.record(z.string(), z.unknown()),
      })
      .partial(),
  }),
})

export const SHOW_FILE = 'show.json'

export function loadShow(dir: string, log: (msg: string) => void = () => {}): ShowState {
  const file = path.join(dir, SHOW_FILE)
  if (!fs.existsSync(file)) return newShow()
  try {
    const parsed = ShowFileSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
    const style = defaultStyle()
    const def = defaultSettings()
    const s = parsed.show.settings
    return {
      settings: {
        ...def,
        ...s,
        osc: { ...def.osc, ...(s.osc as object), events: { ...def.osc.events, ...((s.osc?.events as object) ?? {}) } },
        tcp: { ...def.tcp, ...(s.tcp as object) },
        api: { ...def.api, ...(s.api as object) },
      } as ShowState['settings'],
      lists: parsed.show.lists.map((l) => ({
        ...l,
        style: {
          ...style,
          ...l.style,
          colors: { ...style.colors, ...(l.style.colors ?? {}) },
          show: { ...style.show, ...(l.style.show ?? {}) },
          size: { ...style.size, ...(l.style.size ?? {}) },
          sounds: { ...style.sounds, ...(l.style.sounds ?? {}) },
        },
        undo: [],
        redo: [],
        lastImportId: null,
      })),
    }
  } catch (err) {
    const backup = path.join(dir, `show.corrupt-${Date.now()}.json`)
    try {
      fs.renameSync(file, backup)
    } catch {
      /* ignore */
    }
    log(`show.json unreadable (${(err as Error).message}); moved to ${backup}`)
    return newShow()
  }
}

export function serializeShow(show: ShowState): string {
  return JSON.stringify(
    {
      version: 1,
      show: {
        settings: show.settings,
        lists: show.lists.map(({ undo: _u, redo: _r, ...rest }) => rest),
      },
    },
    null,
    1,
  )
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Write atomically; retries the rename because antivirus/indexers can briefly lock the file on Windows. */
export function writeAtomic(file: string, data: string, tries = 10, delayMs = 100): void {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, data, 'utf8')
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (i >= tries - 1 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
      sleepSync(delayMs)
    }
  }
}

export interface Saver {
  save(show: ShowState): void
  flush(): void
}

export function createSaver(
  dir: string,
  opts: { delayMs?: number; onError?: (err: Error) => void; onSaved?: () => void } = {},
): Saver {
  const delay = opts.delayMs ?? 500
  let pending: ShowState | null = null
  let timer: NodeJS.Timeout | null = null
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, SHOW_FILE)

  const flush = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!pending) return
    const data = serializeShow(pending)
    pending = null
    try {
      writeAtomic(file, data)
      opts.onSaved?.()
    } catch (err) {
      opts.onError?.(err as Error)
    }
  }

  return {
    save(show) {
      pending = show
      if (!timer) timer = setTimeout(flush, delay)
    },
    flush,
  }
}

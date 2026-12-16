import { z } from 'zod'
import { CUE_EVENTS, END_ACTIONS, ROW_TYPES, SOUND_IDS } from './types'

const MAX_MS = 99 * 3_600_000
const ms = z.number().int().min(0).max(MAX_MS)
const hms = z.string().regex(/^\d{2}:\d{2}:\d{2}$/)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const id = z.string().min(1).max(64)
const pct = z.number().int().min(1).max(99)

export const RowTypeSchema = z.enum(ROW_TYPES as [string, ...string[]]) as z.ZodType<import('./types').RowType>
export const EndActionSchema = z.enum(END_ACTIONS as [string, ...string[]]) as z.ZodType<import('./types').EndAction>

export const RowFieldsSchema = z.object({
  cue: z.string().max(32),
  name: z.string().max(200),
  type: RowTypeSchema,
  durationMs: ms,
  endTime: hms.nullable(),
  alert1Ms: ms.nullable(),
  alert2Ms: ms.nullable(),
  endAction: EndActionSchema,
  notes: z.string().max(2000),
  speed: z.number().int().min(10).max(150),
  forceStart: z.boolean(),
  startTime: hms.nullable(),
  autoMessage: z.string().max(500),
  autoMessagePct: pct.nullable(),
})

export const RowSchema = RowFieldsSchema.extend({ id })

/** Rows read from disk or files: Phase 1 rows lack the Phase 2 fields, so they get defaults. */
export const StoredRowSchema = RowSchema.extend({
  speed: z.number().int().min(10).max(150).default(100),
  forceStart: z.boolean().default(false),
  startTime: hms.nullable().default(null),
  autoMessage: z.string().max(500).default(''),
  autoMessagePct: pct.nullable().default(null),
})

const StateColorsSchema = z.object({ bg: color, fg: color })
const ColorsSchema = z.object({
  idle: StateColorsSchema, normal: StateColorsSchema, alert1: StateColorsSchema,
  alert2: StateColorsSchema, overtime: StateColorsSchema, paused: StateColorsSchema,
})
const soundId = z.enum(SOUND_IDS as [string, ...string[]]) as z.ZodType<import('./types').SoundId>
const SoundsSchema = z.object({
  start: soundId.nullable(),
  alert1: soundId.nullable(),
  alert2: soundId.nullable(),
  end: soundId.nullable(),
  volume: z.number().min(0).max(100),
})
const asset = z.string().regex(/^\/media\/[a-f0-9]{16}\.(png|jpg|webp)$/)

export const DisplayStyleSchema = z.object({
  colors: ColorsSchema,
  font: z.string().max(60),
  bold: z.boolean(),
  show: z.object({ clock: z.boolean(), name: z.boolean(), progress: z.boolean(), message: z.boolean(), logo: z.boolean() }),
  // message defaults only when reading stored styles; StylePatchSchema redefines size without defaults
  size: z.object({
    digits: z.number().min(50).max(150),
    name: z.number().min(50).max(150),
    clock: z.number().min(50).max(150),
    message: z.number().min(50).max(300).default(100),
  }),
  progressDirection: z.enum(['ltr', 'rtl']),
  clock24h: z.boolean(),
  clockSeconds: z.boolean(),
  alwaysShowHours: z.boolean(),
  hideLeadingZeros: z.boolean(),
  logo: asset.nullable(),
  background: asset.nullable(),
  backgroundOpacity: z.number().min(0).max(100),
  ndiAlpha: z.boolean(),
  sounds: SoundsSchema.optional(),
})

const P = StateColorsSchema.partial()
export const StylePatchSchema = DisplayStyleSchema.extend({
  sounds: SoundsSchema.partial(),
  colors: z.object({ idle: P, normal: P, alert1: P, alert2: P, overtime: P, paused: P }).partial(),
  show: DisplayStyleSchema.shape.show.partial(),
  // no defaults here: a patch of one size must not reset the others
  size: z
    .object({
      digits: z.number().min(50).max(150),
      name: z.number().min(50).max(150),
      clock: z.number().min(50).max(150),
      message: z.number().min(50).max(300),
    })
    .partial(),
}).partial()

export const ListFileSchema = z.object({
  version: z.literal(1),
  list: z.object({
    name: z.string().min(1).max(100),
    rows: z.array(StoredRowSchema).max(2000),
    autoSchedule: z.boolean().default(false),
    scheduleStart: hms.nullable().default(null),
    style: DisplayStyleSchema.optional(),
  }),
})

export const CommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), rowId: id.optional() }),
  z.object({ type: z.literal('stop') }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('restart') }),
  z.object({ type: z.literal('setNext'), rowId: id }),
  z.object({ type: z.literal('adjust'), ms: z.number().int().min(-MAX_MS).max(MAX_MS) }),
  z.object({
    type: z.literal('addRow'),
    rowType: RowTypeSchema,
    afterId: id.nullable().optional(),
    fields: RowFieldsSchema.partial().optional(),
  }),
  z.object({ type: z.literal('updateRow'), id, patch: RowFieldsSchema.partial() }),
  z.object({ type: z.literal('deleteRows'), ids: z.array(id).min(1).max(2000) }),
  z.object({ type: z.literal('moveRow'), id, toIndex: z.number().int().min(0) }),
  z.object({ type: z.literal('duplicateRow'), id }),
  z.object({ type: z.literal('setMessage'), text: z.string().max(500) }),
  z.object({ type: z.literal('showMessage'), visible: z.boolean() }),
  z.object({ type: z.literal('setMessageMode'), mode: z.enum(['bar', 'full']) }),
  z.object({ type: z.literal('toggleHidden') }),
  z.object({ type: z.literal('toggleClock') }),
  z.object({ type: z.literal('setAutoSchedule'), on: z.boolean() }),
  z.object({ type: z.literal('setScheduleStart'), time: hms.nullable() }),
  z.object({ type: z.literal('setStyle'), patch: StylePatchSchema }),
  z.object({ type: z.literal('importList'), file: ListFileSchema }),
  z.object({ type: z.literal('setSpeed'), percent: z.number().int().min(10).max(150) }),
  z.object({ type: z.literal('adjustSpeed'), delta: z.number().int().min(-140).max(140) }),
  z.object({ type: z.literal('moveNext'), dir: z.union([z.literal(1), z.literal(-1)]) }),
  z.object({ type: z.literal('addMessagePreset'), text: z.string().min(1).max(500) }),
  z.object({ type: z.literal('removeMessagePreset'), index: z.number().int().min(0).max(49) }),
  z.object({ type: z.literal('showMessageText'), text: z.string().min(1).max(500) }),
  z.object({
    type: z.literal('appendRows'),
    rows: z.array(RowFieldsSchema.partial().extend({ type: RowTypeSchema })).min(1).max(200),
    replace: z.boolean(),
    importId: z.string().min(1).max(64),
  }),
  z.object({ type: z.literal('clearLog') }),
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('redo') }),
  // show-level
  z.object({ type: z.literal('addList'), name: z.string().min(1).max(100) }),
  z.object({ type: z.literal('renameList'), listId: id, name: z.string().min(1).max(100) }),
  z.object({ type: z.literal('removeList'), listId: id }),
  z.object({ type: z.literal('toggleOutput'), kind: z.enum(['fullscreen', 'presenter', 'preview', 'ndi']) }),
  z.object({
    type: z.literal('setSettings'),
    patch: z
      .object({
        controlPin: z.string().regex(/^\d{4}$/).nullable(),
        fullscreenDisplayId: z.number().int().nullable(),
        port: z.number().int().min(1024).max(65535),
        activeListId: z.string().max(64).nullable(),
        osc: z
          .object({
            enabled: z.boolean(),
            inPort: z.number().int().min(1024).max(65535),
            bind: z.string().max(64),
            allowFrom: z.array(z.string().max(64)).max(32),
            targets: z.array(z.object({ host: z.string().min(1).max(253), port: z.number().int().min(1).max(65535), enabled: z.boolean() })).max(8),
            events: z
              .object(Object.fromEntries(CUE_EVENTS.map((e) => [e, z.object({ enabled: z.boolean(), address: z.string().regex(/^\/[^\s#*,?[\]{}]*$/).max(200) })])))
              .partial(),
          })
          .partial(),
        tcp: z
          .object({
            enabled: z.boolean(),
            port: z.number().int().min(1024).max(65535),
            bind: z.string().max(64),
            allowFrom: z.array(z.string().max(64)).max(32),
            pushState: z.boolean(),
          })
          .partial(),
        api: z.object({ enabled: z.boolean(), regenerate: z.literal(true) }).partial(),
      })
      .partial(),
  }),
])

export type Command = z.infer<typeof CommandSchema>
export type StylePatch = z.infer<typeof StylePatchSchema>
export type ListFile = z.infer<typeof ListFileSchema>

export const SHOW_COMMANDS = new Set(['addList', 'renameList', 'removeList', 'setSettings', 'toggleOutput'])

export const HelloSchema = z.object({
  role: z.enum(['control', 'display', 'presenter']),
  listId: z.string().max(64).nullable(),
  pin: z.string().max(8).optional(),
  token: z.string().max(128).optional(),
})
export type Hello = z.infer<typeof HelloSchema>

export const CmdEnvelopeSchema = z.object({ listId: z.string().max(64).nullable().optional(), cmd: CommandSchema })

export interface CmdResult {
  ok: boolean
  error?: string
  id?: string
}

export interface HelloAck {
  ok: boolean
  error?: 'bad hello' | 'pin' | 'locked'
  role?: 'control' | 'display' | 'presenter'
  desktop?: boolean
  list?: import('./types').PublicList
  lists?: import('./types').ListSummary[]
  settings?: PublicSettings
  serverNow?: number
  /** only for the desktop window: integration settings including the API key */
  desktopSettings?: DesktopSettings
}

export type DesktopSettings = Pick<import('./types').AppSettings, 'controlPin' | 'osc' | 'tcp' | 'api'>

export interface IntegrationStatus {
  osc: { running: boolean; error?: string }
  tcp: { running: boolean; error?: string }
}

/** Desktop app only: the auto-updater's state, shown in Preferences and the update banner. */
export interface UpdateState {
  current: string
  status: 'disabled' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'none' | 'error'
  /** the newer version, once one is found */
  version?: string
  percent?: number
  error?: string
  /** check (and download) automatically */
  auto: boolean
  lastChecked?: number
}

export interface PublicSettings {
  /** port in use right now */
  port: number
  /** port FreeCue will try first on the next start */
  configuredPort: number
  activeListId: string | null
  outputs: import('./types').OutputsState
  pinSet: boolean
  fullscreenDisplayId: number | null
  serverUtcOffsetMin: number
}

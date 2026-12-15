import { z } from 'zod'
import { END_ACTIONS, ROW_TYPES } from './types'

const MAX_MS = 99 * 3_600_000
const ms = z.number().int().min(0).max(MAX_MS)
const hms = z.string().regex(/^\d{2}:\d{2}:\d{2}$/)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const id = z.string().min(1).max(64)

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
})

export const RowSchema = RowFieldsSchema.extend({ id })

const StateColorsSchema = z.object({ bg: color, fg: color })
const ColorsSchema = z.object({
  idle: StateColorsSchema, normal: StateColorsSchema, alert1: StateColorsSchema,
  alert2: StateColorsSchema, overtime: StateColorsSchema, paused: StateColorsSchema,
})
const asset = z.string().regex(/^\/media\/[a-f0-9]{16}\.(png|jpg|webp)$/)

export const DisplayStyleSchema = z.object({
  colors: ColorsSchema,
  font: z.string().max(60),
  bold: z.boolean(),
  show: z.object({ clock: z.boolean(), name: z.boolean(), progress: z.boolean(), message: z.boolean(), logo: z.boolean() }),
  size: z.object({
    digits: z.number().min(50).max(150),
    name: z.number().min(50).max(150),
    clock: z.number().min(50).max(150),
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
})

const P = StateColorsSchema.partial()
export const StylePatchSchema = DisplayStyleSchema.extend({
  colors: z.object({ idle: P, normal: P, alert1: P, alert2: P, overtime: P, paused: P }).partial(),
  show: DisplayStyleSchema.shape.show.partial(),
  size: DisplayStyleSchema.shape.size.partial(),
}).partial()

export const ListFileSchema = z.object({
  version: z.literal(1),
  list: z.object({
    name: z.string().min(1).max(100),
    rows: z.array(RowSchema).max(2000),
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
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('redo') }),
  // show-level
  z.object({ type: z.literal('addList'), name: z.string().min(1).max(100) }),
  z.object({ type: z.literal('renameList'), listId: id, name: z.string().min(1).max(100) }),
  z.object({ type: z.literal('removeList'), listId: id }),
  z.object({
    type: z.literal('setSettings'),
    patch: z
      .object({
        controlPin: z.string().regex(/^\d{4}$/).nullable(),
        fullscreenDisplayId: z.number().int().nullable(),
        port: z.number().int().min(1024).max(65535),
      })
      .partial(),
  }),
])

export type Command = z.infer<typeof CommandSchema>
export type StylePatch = z.infer<typeof StylePatchSchema>
export type ListFile = z.infer<typeof ListFileSchema>

export const SHOW_COMMANDS = new Set(['addList', 'renameList', 'removeList', 'setSettings'])

export const HelloSchema = z.object({
  role: z.enum(['control', 'display', 'presenter']),
  listId: z.string().max(64).nullable(),
  pin: z.string().max(8).optional(),
  token: z.string().max(128).optional(),
})
export type Hello = z.infer<typeof HelloSchema>

export const CmdEnvelopeSchema = z.object({ listId: z.string().max(64).nullable(), cmd: CommandSchema })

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
}

export interface PublicSettings {
  /** port in use right now */
  port: number
  /** port FreeCue will try first on the next start */
  configuredPort: number
  pinSet: boolean
  fullscreenDisplayId: number | null
  serverUtcOffsetMin: number
}

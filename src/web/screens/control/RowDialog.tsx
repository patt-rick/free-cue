import { useState } from 'react'
import { formatHms, formatShort, parseDuration, parseTimeOfDay } from '../../../shared/format'
import { END_ACTIONS, ROW_TYPES, type EndAction, type Row, type RowFields, type RowType } from '../../../shared/types'
import { useShowContext } from '../../api/socket'
import { END_ACTION_LABEL } from './CueGrid'
import { TYPE_LABEL } from './MenuBar'
import { Modal } from './Modal'

export type RowDialogState = { mode: 'new'; afterId: string | null } | { mode: 'edit'; rowId: string }

interface Form {
  type: RowType
  cue: string
  name: string
  duration: string
  endTime: string
  alert1On: boolean
  alert1: string
  alert2On: boolean
  alert2: string
  endAction: EndAction
  duplicates: string
  speed: string
  forceStart: boolean
  startTime: string
  autoMessageOn: boolean
  autoMessagePct: string
  autoMessage: string
}

function toForm(r: Partial<Row> | undefined): Form {
  return {
    type: r?.type ?? 'countdown',
    cue: r?.cue ?? '',
    name: r?.name ?? '',
    duration: formatHms(r?.durationMs ?? 600_000),
    endTime: r?.endTime ? (r.endTime.endsWith(':00') ? r.endTime.slice(0, 5) : r.endTime) : '',
    alert1On: r ? r.alert1Ms != null : true,
    alert1: formatShort(r?.alert1Ms ?? 90_000),
    alert2On: r ? r.alert2Ms != null : false,
    alert2: formatShort(r?.alert2Ms ?? 30_000),
    endAction: r?.endAction ?? 'hold',
    duplicates: '1',
    speed: String(r?.speed ?? 100),
    forceStart: r?.forceStart ?? false,
    startTime: r?.startTime ? (r.startTime.endsWith(':00') ? r.startTime.slice(0, 5) : r.startTime) : '',
    autoMessageOn: r?.autoMessagePct != null,
    autoMessagePct: String(r?.autoMessagePct ?? 80),
    autoMessage: r?.autoMessage ?? '',
  }
}

/** Parse "mm:ss", "h:mm:ss" or plain seconds for alert thresholds. */
function parseAlert(s: string): number | null {
  const t = s.trim()
  if (/^\d+$/.test(t)) return Number(t) * 1000
  return parseDuration(t)
}

export function validate(f: Form): { fields?: Partial<RowFields>; errors: Partial<Record<keyof Form, string>> } {
  const errors: Partial<Record<keyof Form, string>> = {}
  const timed = f.type === 'countdown' || f.type === 'countup'
  const alerts = timed || f.type === 'endtime'
  const durationMs = timed ? parseDuration(f.duration) : 0
  if (timed && (durationMs == null || durationMs <= 0)) errors.duration = 'Enter a duration like 10:00 or 1:30:00'
  const endTime = f.type === 'endtime' ? parseTimeOfDay(f.endTime) : null
  if (f.type === 'endtime' && !endTime) errors.endTime = 'Enter a time of day like 14:30'
  const a1 = alerts && f.alert1On ? parseAlert(f.alert1) : null
  if (alerts && f.alert1On && a1 == null) errors.alert1 = 'Enter mm:ss'
  const a2 = alerts && f.alert2On ? parseAlert(f.alert2) : null
  if (alerts && f.alert2On && a2 == null) errors.alert2 = 'Enter mm:ss'
  const dup = Number(f.duplicates)
  if (!Number.isInteger(dup) || dup < 1 || dup > 50) errors.duplicates = '1 to 50'
  const speedable = f.type === 'countdown' || f.type === 'countup' || f.type === 'stopwatch'
  const speed = Number(f.speed)
  if (speedable && (!Number.isInteger(speed) || speed < 10 || speed > 150)) errors.speed = '10 to 150'
  const runnable = f.type !== 'text' && f.type !== 'spacer'
  const startTime = runnable && f.forceStart ? parseTimeOfDay(f.startTime) : null
  if (runnable && f.forceStart && !startTime) errors.startTime = 'Enter a time of day like 09:00'
  const autoOn = f.type === 'countdown' && !!f.autoMessageOn
  const autoPct = Number(f.autoMessagePct ?? '')
  const autoText = (f.autoMessage ?? '').trim().slice(0, 500)
  if (autoOn && (!Number.isInteger(autoPct) || autoPct < 1 || autoPct > 99)) errors.autoMessagePct = '1 to 99'
  if (autoOn && !autoText) errors.autoMessage = 'Enter the message to show'
  if (Object.keys(errors).length) return { errors }
  return {
    errors,
    fields: {
      type: f.type,
      cue: f.cue.slice(0, 32),
      name: f.name.slice(0, 200),
      durationMs: durationMs ?? 0,
      endTime,
      alert1Ms: a1,
      alert2Ms: a2,
      endAction: f.endAction,
      speed: speedable ? speed : 100,
      forceStart: runnable && f.forceStart,
      startTime: runnable && f.forceStart ? startTime : null,
      autoMessage: autoOn ? autoText : (f.autoMessage ?? '').trim().slice(0, 500),
      autoMessagePct: autoOn ? autoPct : null,
    },
  }
}

export function RowDialog({ state, onClose, onCreated }: { state: RowDialogState; onClose(): void; onCreated(ids: string[]): void }) {
  const { list, send } = useShowContext()
  const editing = state.mode === 'edit' ? list?.rows.find((r) => r.id === state.rowId) : undefined
  const [form, setForm] = useState<Form>(() => toForm(editing))
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({})
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  const timed = form.type === 'countdown' || form.type === 'countup'
  const alerts = timed || form.type === 'endtime'
  const hasEnd = alerts

  const submit = async () => {
    const res = validate(form)
    setErrors(res.errors)
    if (!res.fields) return
    if (state.mode === 'edit' && editing) {
      await send({ type: 'updateRow', id: editing.id, patch: res.fields })
      onClose()
      return
    }
    const ids: string[] = []
    let after = state.mode === 'new' ? state.afterId : null
    for (let i = 0; i < Number(form.duplicates); i++) {
      const r = await send({ type: 'addRow', rowType: form.type, afterId: after, fields: res.fields })
      if (!r.id) break
      ids.push(r.id)
      after = r.id
    }
    onCreated(ids)
    onClose()
  }

  if (state.mode === 'edit' && !editing) return null

  return (
    <Modal title={state.mode === 'edit' ? 'Edit timer' : 'New timer'} subtitle={editing?.name || undefined} onClose={onClose} width={460}>
      <form
        className="fc-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label className="fc-field">
          <span>Type</span>
          <select value={form.type} onChange={(e) => set('type', e.target.value as RowType)} autoFocus>
            {ROW_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="fc-field">
          <span>Cue</span>
          <input value={form.cue} placeholder="optional, e.g. Q1" onChange={(e) => set('cue', e.target.value)} />
        </label>
        <label className="fc-field">
          <span>Name</span>
          <input value={form.name} placeholder="optional" onChange={(e) => set('name', e.target.value)} />
        </label>
        {timed && (
          <label className="fc-field">
            <span>Duration</span>
            <input value={form.duration} onChange={(e) => set('duration', e.target.value)} className={errors.duration ? 'invalid' : ''} />
            {errors.duration && <em>{errors.duration}</em>}
          </label>
        )}
        {form.type === 'endtime' && (
          <label className="fc-field">
            <span>Ends at</span>
            <input value={form.endTime} placeholder="14:30" onChange={(e) => set('endTime', e.target.value)} className={errors.endTime ? 'invalid' : ''} />
            {errors.endTime && <em>{errors.endTime}</em>}
          </label>
        )}
        {alerts && (
          <>
            <div className="fc-field">
              <span>Alert 1</span>
              <div className="fc-inline">
                <input type="checkbox" checked={form.alert1On} onChange={(e) => set('alert1On', e.target.checked)} aria-label="Use alert 1" />
                <input value={form.alert1} disabled={!form.alert1On} onChange={(e) => set('alert1', e.target.value)} className={errors.alert1 ? 'invalid' : ''} aria-label="Alert 1 time left" />
                <small>left (orange)</small>
              </div>
            </div>
            <div className="fc-field">
              <span>Alert 2</span>
              <div className="fc-inline">
                <input type="checkbox" checked={form.alert2On} onChange={(e) => set('alert2On', e.target.checked)} aria-label="Use alert 2" />
                <input value={form.alert2} disabled={!form.alert2On} onChange={(e) => set('alert2', e.target.value)} className={errors.alert2 ? 'invalid' : ''} aria-label="Alert 2 time left" />
                <small>left (red)</small>
              </div>
            </div>
          </>
        )}
        {hasEnd && (
          <label className="fc-field">
            <span>At zero</span>
            <select value={form.endAction} onChange={(e) => set('endAction', e.target.value as EndAction)}>
              {END_ACTIONS.filter((a) => a !== 'repeat' || timed).map((a) => (
                <option key={a} value={a}>
                  {END_ACTION_LABEL[a]}
                </option>
              ))}
            </select>
          </label>
        )}
        {(timed || form.type === 'stopwatch') && (
          <label className="fc-field">
            <span>Speed %</span>
            <input value={form.speed} inputMode="numeric" onChange={(e) => set('speed', e.target.value.replace(/\D/g, ''))} className={errors.speed ? 'invalid' : ''} />
            {errors.speed && <em>{errors.speed}</em>}
          </label>
        )}
        {form.type !== 'text' && form.type !== 'spacer' && (
          <div className="fc-field">
            <span>Start at</span>
            <div className="fc-inline">
              <input type="checkbox" checked={form.forceStart} onChange={(e) => set('forceStart', e.target.checked)} aria-label="Start automatically" />
              <input value={form.startTime} placeholder="09:00" disabled={!form.forceStart} onChange={(e) => set('startTime', e.target.value)} className={errors.startTime ? 'invalid' : ''} aria-label="Start time" />
              <small>starts by itself</small>
            </div>
            {errors.startTime && <em>{errors.startTime}</em>}
          </div>
        )}
        {form.type === 'countdown' && (
          <div className="fc-field">
            <span>Message</span>
            <div className="fc-inline">
              <input type="checkbox" checked={form.autoMessageOn} onChange={(e) => set('autoMessageOn', e.target.checked)} aria-label="Show a message automatically" />
              <small>at</small>
              <input
                value={form.autoMessagePct}
                inputMode="numeric"
                style={{ width: 48 }}
                disabled={!form.autoMessageOn}
                onChange={(e) => set('autoMessagePct', e.target.value.replace(/\D/g, ''))}
                className={errors.autoMessagePct ? 'invalid' : ''}
                aria-label="Message at percent"
              />
              <small>% of the time</small>
            </div>
            <input
              value={form.autoMessage}
              placeholder="e.g. Please wrap up"
              maxLength={500}
              disabled={!form.autoMessageOn}
              onChange={(e) => set('autoMessage', e.target.value)}
              className={errors.autoMessage ? 'invalid' : ''}
              aria-label="Automatic message"
              style={{ gridColumn: 2 }}
            />
            {(errors.autoMessagePct || errors.autoMessage) && <em>{errors.autoMessagePct ?? errors.autoMessage}</em>}
          </div>
        )}
        {state.mode === 'new' && (
          <label className="fc-field">
            <span>Copies</span>
            <input type="number" min={1} max={50} value={form.duplicates} onChange={(e) => set('duplicates', e.target.value)} className={errors.duplicates ? 'invalid' : ''} />
          </label>
        )}
        <div className="fc-dialog-actions">
          <button type="button" className="fc-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="fc-btn primary">
            {state.mode === 'edit' ? 'Save' : 'Insert'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

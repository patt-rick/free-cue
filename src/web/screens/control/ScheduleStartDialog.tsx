import { useState } from 'react'
import { parseTimeOfDay } from '../../../shared/format'
import { useShowContext } from '../../api/socket'
import { Modal } from './Modal'

export function ScheduleStartDialog({ onClose }: { onClose(): void }) {
  const { list, send } = useShowContext()
  const [text, setText] = useState(list?.scheduleStart?.slice(0, 5) ?? '')
  const parsed = text.trim() === '' ? null : parseTimeOfDay(text)
  const invalid = text.trim() !== '' && parsed == null
  return (
    <Modal title="Schedule start" onClose={onClose} width={380}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (invalid) return
          void send({ type: 'setScheduleStart', time: parsed }).then(onClose)
        }}
      >
        <p className="fc-muted">The time the first timer is planned to start. Leave it empty to plan from now.</p>
        <label className="fc-field">
          <span>Start at</span>
          <input autoFocus value={text} placeholder="09:00" onChange={(e) => setText(e.target.value)} className={invalid ? 'invalid' : ''} />
        </label>
        {!list?.autoSchedule && <p className="fc-muted">Turn on Options → Auto schedule to see planned times in the list.</p>}
        <div className="fc-dialog-actions">
          <button type="button" className="fc-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="fc-btn primary" disabled={invalid}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  )
}

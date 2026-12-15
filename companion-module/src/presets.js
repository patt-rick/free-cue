// Presets (module-base v2 format: a section structure plus a dictionary of preset definitions).
import { COLORS } from './feedbacks.js'

/**
 * Variable references use the connection label. Companion names a new connection after the manifest
 * shortname ("freecue"); a user who renames the connection must edit the button text to match.
 */
const LABEL = 'freecue'

const button = (name, text, actionId, options = {}, feedbacks = []) => ({
  type: 'simple',
  name,
  style: { text, size: '18', color: COLORS.white, bgcolor: COLORS.black },
  steps: [{ down: [{ actionId, options }], up: [] }],
  feedbacks,
})

export function presetDefinitions() {
  const presets = {
    start: button('Start', 'START', 'start', {}, [
      { feedbackId: 'running', options: {}, style: { bgcolor: COLORS.green, color: COLORS.white } },
    ]),
    stop: button('Stop', 'STOP', 'stop'),
    pause: button('Pause / resume', 'PAUSE', 'pause_resume', {}, [
      { feedbackId: 'paused', options: {}, style: { bgcolor: COLORS.grey, color: COLORS.white } },
    ]),
    plus_1min: button('+1 min', '+1 MIN', 'plus_1min'),
    minus_1min: button('−1 min', '−1 MIN', 'minus_1min'),
    timer_display: {
      type: 'simple',
      name: 'Timer display',
      style: { text: `$(${LABEL}:display)`, size: 'auto', color: COLORS.white, bgcolor: COLORS.black },
      steps: [{ down: [{ actionId: 'pause_resume', options: {} }], up: [] }],
      feedbacks: [
        { feedbackId: 'state_is', options: { state: 'alert1' }, style: { bgcolor: COLORS.alert1, color: COLORS.white } },
        { feedbackId: 'state_is', options: { state: 'alert2' }, style: { bgcolor: COLORS.alert2, color: COLORS.white } },
        { feedbackId: 'state_is', options: { state: 'overtime' }, style: { bgcolor: COLORS.alert2, color: COLORS.white } },
      ],
    },
  }
  const structure = [
    {
      id: 'transport',
      name: 'Transport',
      definitions: ['start', 'stop', 'pause', 'plus_1min', 'minus_1min'],
    },
    {
      id: 'display',
      name: 'Display',
      description: 'Shows the timer; the colour follows the alert and overtime states. Press to pause or resume.',
      definitions: ['timer_display'],
    },
  ]
  return { structure, presets }
}

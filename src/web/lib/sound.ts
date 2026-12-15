import { useEffect, useState } from 'react'
import type { CueEvent, SoundId, SoundSettings } from '../../shared/types'

export const SOUND_LABEL: Record<SoundId, string> = {
  chime: 'Chime',
  beep: 'Beep',
  double: 'Double beep',
  bell: 'Bell',
  buzzer: 'Buzzer',
  tick: 'Tick',
}

let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return null
  if (!ctx) ctx = new AudioContext()
  return ctx
}

export function audioSuspended(): boolean {
  return audio()?.state === 'suspended'
}

export async function unlockAudio(): Promise<void> {
  await audio()?.resume()
}

function tone(ac: AudioContext, out: AudioNode, freq: number, start: number, dur: number, type: OscillatorType, peak: number) {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(peak, start + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  osc.connect(g).connect(out)
  osc.start(start)
  osc.stop(start + dur + 0.05)
}

/** Play a built-in sound (synthesised, no files). Volume 0–100. */
export function playSound(id: SoundId, volume = 80): void {
  const ac = audio()
  if (!ac || volume <= 0) return
  if (ac.state === 'suspended') void ac.resume()
  const out = ac.createGain()
  out.gain.value = Math.min(1, volume / 100)
  out.connect(ac.destination)
  const t = ac.currentTime + 0.02
  switch (id) {
    case 'chime':
      tone(ac, out, 880, t, 0.9, 'sine', 0.6)
      tone(ac, out, 1320, t + 0.12, 1.1, 'sine', 0.4)
      break
    case 'beep':
      tone(ac, out, 1000, t, 0.25, 'square', 0.25)
      break
    case 'double':
      tone(ac, out, 1000, t, 0.18, 'square', 0.25)
      tone(ac, out, 1000, t + 0.26, 0.18, 'square', 0.25)
      break
    case 'bell':
      tone(ac, out, 660, t, 1.8, 'triangle', 0.7)
      tone(ac, out, 1650, t, 1.2, 'sine', 0.25)
      break
    case 'buzzer':
      tone(ac, out, 180, t, 0.9, 'sawtooth', 0.35)
      tone(ac, out, 186, t, 0.9, 'sawtooth', 0.35)
      break
    case 'tick':
      tone(ac, out, 2000, t, 0.05, 'square', 0.3)
      break
  }
}

/** Which configured sound (if any) a cue event triggers. */
export function soundFor(ev: CueEvent, s: SoundSettings | undefined): SoundId | null {
  if (!s) return null
  switch (ev.type) {
    case 'start':
      return s.start
    case 'alert1':
      return s.alert1
    case 'alert2':
      return s.alert2
    case 'zero':
      return s.end
    default:
      return null
  }
}

export function hasSounds(s: SoundSettings | undefined): boolean {
  return !!s && !!(s.start || s.alert1 || s.alert2 || s.end) && s.volume > 0
}

/**
 * Play sound cues for server events (never on first render or reconnect: events only arrive when they happen).
 * Returns whether the browser is blocking audio until the user taps.
 */
export function useSoundCues(
  enabled: boolean,
  onEvent: (cb: (e: CueEvent) => void) => () => void,
  sounds: SoundSettings | undefined,
  play: (id: SoundId, volume: number) => void = playSound,
): { blocked: boolean } {
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    if (!enabled) return
    setBlocked(hasSounds(sounds) && audioSuspended())
    return onEvent((ev) => {
      const id = soundFor(ev, sounds)
      if (id && sounds) play(id, sounds.volume)
      setBlocked(hasSounds(sounds) && audioSuspended())
    })
  }, [enabled, onEvent, sounds, play])
  return { blocked }
}

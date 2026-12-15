import type { CueEvent, OscSettings } from '../../shared/types'
import { encodeMessage } from './codec'

export interface OscPacket {
  host: string
  port: number
  data: Buffer
}

/** Packets to send for one cue event: the event's address to every enabled target. */
export function oscOutPackets(ev: CueEvent, listName: string, s: OscSettings): OscPacket[] {
  if (!s.enabled) return []
  const cfg = s.events[ev.type]
  if (!cfg?.enabled || !cfg.address) return []
  const data = encodeMessage(cfg.address, [
    { type: 's', value: listName },
    { type: 's', value: ev.cue },
    { type: 's', value: ev.name },
    { type: 'i', value: ev.remainingMs == null ? 0 : Math.round(ev.remainingMs / 1000) },
  ])
  return s.targets.filter((t) => t.enabled && t.host && t.port > 0).map((t) => ({ host: t.host, port: t.port, data }))
}

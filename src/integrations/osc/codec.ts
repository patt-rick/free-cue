// Minimal OSC 1.0 codec: messages and bundles with i, f, s, b, T, F, N arguments.

export type OscArg =
  | { type: 'i'; value: number }
  | { type: 'f'; value: number }
  | { type: 's'; value: string }
  | { type: 'b'; value: Buffer }
  | { type: 'T' }
  | { type: 'F' }
  | { type: 'N' }

export interface OscMessage {
  address: string
  args: OscArg[]
}

const pad4 = (n: number) => (n + 3) & ~3

function encodeString(s: string): Buffer {
  const raw = Buffer.from(s, 'utf8')
  const out = Buffer.alloc(pad4(raw.length + 1))
  raw.copy(out)
  return out
}

export function encodeMessage(address: string, args: OscArg[] = []): Buffer {
  const parts: Buffer[] = [encodeString(address), encodeString(',' + args.map((a) => a.type).join(''))]
  for (const a of args) {
    switch (a.type) {
      case 'i': {
        const b = Buffer.alloc(4)
        b.writeInt32BE(Math.trunc(a.value))
        parts.push(b)
        break
      }
      case 'f': {
        const b = Buffer.alloc(4)
        b.writeFloatBE(a.value)
        parts.push(b)
        break
      }
      case 's':
        parts.push(encodeString(a.value))
        break
      case 'b': {
        const len = Buffer.alloc(4)
        len.writeInt32BE(a.value.length)
        const data = Buffer.alloc(pad4(a.value.length))
        a.value.copy(data)
        parts.push(len, data)
        break
      }
      default:
        break
    }
  }
  return Buffer.concat(parts)
}

class Reader {
  pos = 0
  constructor(private readonly buf: Buffer) {}
  string(): string {
    const end = this.buf.indexOf(0, this.pos)
    if (end < 0) throw new Error('unterminated string')
    const s = this.buf.toString('utf8', this.pos, end)
    this.pos = pad4(end + 1)
    if (this.pos > this.buf.length) throw new Error('short string padding')
    return s
  }
  int(): number {
    if (this.pos + 4 > this.buf.length) throw new Error('short int')
    const v = this.buf.readInt32BE(this.pos)
    this.pos += 4
    return v
  }
  float(): number {
    if (this.pos + 4 > this.buf.length) throw new Error('short float')
    const v = this.buf.readFloatBE(this.pos)
    this.pos += 4
    return v
  }
  blob(): Buffer {
    const len = this.int()
    if (len < 0 || this.pos + len > this.buf.length) throw new Error('bad blob')
    const b = Buffer.from(this.buf.subarray(this.pos, this.pos + len))
    this.pos += pad4(len)
    return b
  }
}

function decodeMessage(buf: Buffer): OscMessage {
  const r = new Reader(buf)
  const address = r.string()
  if (!address.startsWith('/')) throw new Error('bad address')
  const args: OscArg[] = []
  if (r.pos >= buf.length) return { address, args }
  const tags = r.string()
  if (!tags.startsWith(',')) throw new Error('bad type tags')
  for (const t of tags.slice(1)) {
    switch (t) {
      case 'i':
        args.push({ type: 'i', value: r.int() })
        break
      case 'f':
        args.push({ type: 'f', value: r.float() })
        break
      case 's':
      case 'S':
        args.push({ type: 's', value: r.string() })
        break
      case 'b':
        args.push({ type: 'b', value: r.blob() })
        break
      case 'T':
        args.push({ type: 'T' })
        break
      case 'F':
        args.push({ type: 'F' })
        break
      case 'N':
      case 'I':
        args.push({ type: 'N' })
        break
      default:
        throw new Error(`unsupported type ${t}`)
    }
  }
  return { address, args }
}

/** Decode a packet into messages (bundles flattened). Malformed input yields [] and never throws. */
export function decodePacket(buf: Buffer, depth = 0): OscMessage[] {
  try {
    if (depth > 8) return []
    if (buf.length >= 16 && buf.toString('ascii', 0, 8) === '#bundle\0') {
      const out: OscMessage[] = []
      let pos = 16 // '#bundle\0' + 8-byte time tag
      while (pos + 4 <= buf.length) {
        const size = buf.readInt32BE(pos)
        pos += 4
        if (size <= 0 || pos + size > buf.length) break
        out.push(...decodePacket(buf.subarray(pos, pos + size), depth + 1))
        pos += size
      }
      return out
    }
    return [decodeMessage(buf)]
  } catch {
    return []
  }
}

/** First argument as a number (i or f), else undefined. */
export function numArg(m: OscMessage, i = 0): number | undefined {
  const a = m.args[i]
  if (!a) return undefined
  if (a.type === 'i' || a.type === 'f') return Number.isFinite(a.value) ? a.value : undefined
  if (a.type === 'T') return 1
  if (a.type === 'F') return 0
  if (a.type === 's' && a.value.trim() !== '' && Number.isFinite(Number(a.value))) return Number(a.value)
  return undefined
}

export function strArg(m: OscMessage, i = 0): string | undefined {
  const a = m.args[i]
  if (!a) return undefined
  if (a.type === 's') return a.value
  if (a.type === 'i' || a.type === 'f') return String(a.value)
  return undefined
}

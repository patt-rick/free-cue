import crypto from 'node:crypto'

export function isLoopback(addr: string | undefined | null): boolean {
  if (!addr) return false
  const a = addr.toLowerCase()
  if (a === '::1' || a === '0:0:0:0:0:0:0:1') return true
  const v4 = a.startsWith('::ffff:') ? a.slice(7) : a
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4)
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb)
}

export type PinResult = 'ok' | 'bad' | 'locked'

/** PIN checks with per-IP and global failure limits over a sliding window. */
export class PinGuard {
  private failures = new Map<string, number[]>()
  private global: number[] = []
  /** IPs that have entered the right PIN; a flood from elsewhere does not lock them out */
  private known = new Set<string>()

  constructor(
    private readonly opts: { perIp?: number; total?: number; windowMs?: number; now?: () => number } = {},
  ) {}

  private prune(list: number[], now: number): number[] {
    const w = this.opts.windowMs ?? 60_000
    return list.filter((t) => now - t < w)
  }

  check(ip: string, pin: string | undefined, expected: string): PinResult {
    const now = (this.opts.now ?? Date.now)()
    const mine = this.prune(this.failures.get(ip) ?? [], now)
    this.global = this.prune(this.global, now)
    if (pin == null || pin === '') return mine.length >= (this.opts.perIp ?? 5) ? 'locked' : 'bad'
    const globallyLocked = this.global.length >= (this.opts.total ?? 20) && !this.known.has(ip)
    if (mine.length >= (this.opts.perIp ?? 5) || globallyLocked) return 'locked'
    if (safeEqual(pin, expected)) {
      this.failures.delete(ip)
      this.known.add(ip)
      return 'ok'
    }
    mine.push(now)
    this.global.push(now)
    this.failures.set(ip, mine)
    return 'bad'
  }
}

/**
 * Reject cross-site WebSocket/HTTP requests: when a browser sends an Origin, it must match the Host
 * it is talking to. Non-browser clients (no Origin) are allowed.
 */
export function originAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true
  if (!host) return false
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

/**
 * Defeat DNS rebinding: the Host header must name this machine (loopback, a LAN address or the hostname),
 * never an attacker's domain that happens to resolve here.
 */
export function hostAllowed(host: string | undefined, allowed: () => string[]): boolean {
  if (!host) return false
  let name = host.toLowerCase()
  if (name.startsWith('[')) name = name.slice(0, name.indexOf(']') + 1)
  else name = name.replace(/:\d+$/, '')
  if (name === 'localhost' || name === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(name)) return true
  return allowed().some((a) => a.toLowerCase() === name)
}

export function newToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

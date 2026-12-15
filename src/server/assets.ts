import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const ASSET_NAME = /^[a-f0-9]{16}\.(png|jpg|webp)$/
export const MAX_ASSET_BYTES = 10 * 1024 * 1024

export function sniffImage(buf: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

/** Store an image under a content hash; returns its public URL path or an error code. */
export function saveAsset(dir: string, data: Buffer): { url: string } | { error: 'too large' | 'not an image' } {
  if (data.length > MAX_ASSET_BYTES) return { error: 'too large' }
  const ext = sniffImage(data)
  if (!ext) return { error: 'not an image' }
  fs.mkdirSync(dir, { recursive: true })
  const name = `${crypto.createHash('sha256').update(data).digest('hex').slice(0, 16)}.${ext}`
  const file = path.join(dir, name)
  if (!fs.existsSync(file)) fs.writeFileSync(file, data)
  return { url: `/assets/${name}` }
}

export const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }

import { useCallback, useMemo, useRef, useState } from 'react'

export type ToastKind = 'error' | 'warn' | 'info'
export interface ToastItem {
  id: number
  text: string
  kind: ToastKind
}

export function useToasts() {
  const [items, setItems] = useState<ToastItem[]>([])
  const seq = useRef(0)
  const push = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = ++seq.current
    setItems((xs) => [...xs.filter((x) => x.text !== text), { id, text, kind }].slice(-4))
    const ttl = kind === 'warn' ? 12_000 : 4_000
    window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), ttl)
  }, [])
  return useMemo(() => ({ items, push }), [items, push])
}

export function Toasts({ items }: { items: ToastItem[] }) {
  return (
    <div className="fc-toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`fc-toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  )
}

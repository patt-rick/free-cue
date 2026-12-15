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
    // warnings stay until dismissed; errors and info fade
    if (kind !== 'warn') window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4_000)
  }, [])
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), [])
  return useMemo(() => ({ items, push, dismiss }), [items, push, dismiss])
}

export function Toasts({ items, onDismiss }: { items: ToastItem[]; onDismiss(id: number): void }) {
  return (
    <div className="fc-toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <button key={t.id} className={`fc-toast ${t.kind}`} onClick={() => onDismiss(t.id)} title="Dismiss">
          {t.text}
        </button>
      ))}
    </div>
  )
}

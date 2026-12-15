import { useEffect, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  width = 520,
}: {
  title: string
  subtitle?: string
  onClose(): void
  children: ReactNode
  width?: number
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="fc-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fc-dialog" role="dialog" aria-modal="true" aria-label={title} style={{ width }}>
        <header className="fc-dialog-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p className="fc-muted">{subtitle}</p>}
          </div>
          <button className="fc-icon-btn" onClick={onClose} title="Close">
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="fc-dialog-body">{children}</div>
      </div>
    </div>
  )
}

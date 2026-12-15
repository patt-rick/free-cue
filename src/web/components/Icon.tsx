import type { JSX } from 'react'

export type IconName =
  | 'play'
  | 'stop'
  | 'pause'
  | 'restart'
  | 'next'
  | 'plus'
  | 'minus'
  | 'hide'
  | 'clock'
  | 'edit'
  | 'message'
  | 'share'
  | 'sun'
  | 'moon'
  | 'grip'
  | 'pencil'
  | 'close'
  | 'undo'
  | 'redo'
  | 'chevron'

const paths: Record<IconName, JSX.Element> = {
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" />,
  pause: (
    <g fill="currentColor">
      <rect x="6.5" y="5.5" width="4" height="13" rx="1" />
      <rect x="13.5" y="5.5" width="4" height="13" rx="1" />
    </g>
  ),
  restart: <path d="M5 12a7 7 0 1 0 2.1-5M5 4v4.5h4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
  next: <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />,
  plus: <path d="M12 6v12M6 12h12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />,
  minus: <path d="M6 12h12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />,
  hide: <rect x="4.5" y="4.5" width="15" height="15" rx="2" fill="currentColor" />,
  clock: (
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </g>
  ),
  edit: <path d="M5 19l1-4L15.5 5.5l3 3L9 18zM13.5 7.5l3 3" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />,
  pencil: <path d="M5 19l1-4L15.5 5.5l3 3L9 18z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />,
  message: (
    <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
      <path d="M4.5 6.5h15v9h-8l-4 3v-3h-3z" />
      <circle cx="9" cy="11" r="0.6" fill="currentColor" />
      <circle cx="12" cy="11" r="0.6" fill="currentColor" />
      <circle cx="15" cy="11" r="0.6" fill="currentColor" />
    </g>
  ),
  share: <path d="M12 4v11M7.5 8.5L12 4l4.5 4.5M5 13v6h14v-6" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />,
  sun: (
    <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </g>
  ),
  moon: <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />,
  grip: (
    <g fill="currentColor">
      {[8, 12, 16].map((y) => (
        <g key={y}>
          <circle cx="9.5" cy={y} r="1.2" />
          <circle cx="14.5" cy={y} r="1.2" />
        </g>
      ))}
    </g>
  ),
  close: <path d="M7 7l10 10M17 7L7 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />,
  undo: <path d="M9 7L5 11l4 4M5.5 11H14a4.5 4.5 0 0 1 0 9h-2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />,
  redo: <path d="M15 7l4 4-4 4M18.5 11H10a4.5 4.5 0 0 0 0 9h2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />,
  chevron: <path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />,
}

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {paths[name]}
    </svg>
  )
}

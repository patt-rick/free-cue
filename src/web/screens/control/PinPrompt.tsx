import { useState } from 'react'
import './control.css'

export function PinPrompt({ locked, onSubmit }: { locked: boolean; onSubmit: (pin: string) => void }) {
  const [pin, setPin] = useState('')
  return (
    <div className="fc-control theme-light fc-pin">
      <form
        className="fc-pin-card"
        onSubmit={(e) => {
          e.preventDefault()
          if (/^\d{4}$/.test(pin)) onSubmit(pin)
        }}
      >
        <h1>FreeCue control</h1>
        <p>Enter the 4-digit PIN shown in FreeCue under Options → Preferences → Network.</p>
        <input
          autoFocus
          inputMode="numeric"
          maxLength={4}
          value={pin}
          aria-label="PIN"
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
        {locked && <p className="fc-pin-error">Too many wrong PINs. Wait a minute and try again.</p>}
        <button type="submit" className="fc-btn primary" disabled={pin.length !== 4}>
          Connect
        </button>
      </form>
    </div>
  )
}

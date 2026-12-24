import { useEffect, useRef, useState } from 'react'

export function Clock({ end, onEnd }: { end: number; onEnd: () => void }): React.JSX.Element {
  const [now, setNow] = useState(Date.now)
  const latest = useRef(onEnd)
  useEffect(() => {
    latest.current = onEnd
  }, [onEnd])
  useEffect(() => {
    const id = window.setInterval(() => {
      const at = Date.now()
      setNow(at)
      if (at >= end) {
        window.clearInterval(id)
        latest.current()
      }
    }, 500)
    return () => window.clearInterval(id)
  }, [end])
  const left = Math.max(0, Math.ceil((end - now) / 1000))
  return (
    <b role="timer" className="tabular-nums text-accent">
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </b>
  )
}

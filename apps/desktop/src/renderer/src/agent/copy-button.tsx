import { useEffect, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { useChatText } from './chat-text'

const SHOW_MS = 2000

/** Copies on this PC and says whether it worked. */
export function CopyButton({
  text,
  label
}: {
  text: string
  label: 'copy' | 'copyCode'
}): React.JSX.Element {
  const say = useChatText()
  const [result, setResult] = useState<'copied' | 'copyFailed' | null>(null)
  useEffect(() => {
    if (!result) return
    const id = window.setTimeout(() => setResult(null), SHOW_MS)
    return () => window.clearTimeout(id)
  }, [result])
  const Icon = result === 'copied' ? Check : result ? X : Copy
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-label={say(label)}
        title={say(label)}
        onClick={() => {
          // `clipboard` is missing or refuses when the window is not in front.
          Promise.resolve()
            .then(() => navigator.clipboard.writeText(text))
            .then(
              () => setResult('copied'),
              () => setResult('copyFailed')
            )
        }}
        className="chat-icon"
      >
        <Icon aria-hidden size={15} />
      </button>
      <span role="status" className="text-xs text-muted">
        {result && say(result)}
      </span>
    </span>
  )
}

import { useState } from 'react'
import type { LectureApi } from '@jarvis/shared'
import { Button } from '../components/ui/button'

export function WebAssist({ browser }: { browser: LectureApi }): React.JSX.Element {
  const [prompt, setPrompt] = useState('')
  const [reply, setReply] = useState('')
  const [status, setStatus] = useState('')
  async function capture(): Promise<void> {
    const text = await browser.capture().catch(() => null)
    if (text === null) {
      setStatus('Capture failed or reply exceeds 30,000 characters. Paste a shorter excerpt.')
      return
    }
    if (text) setReply(text)
    setStatus(
      text
        ? 'Captured. Review the Markdown before using it.'
        : 'No visible reply. Check the site or paste manually.'
    )
  }
  return (
    <>
      <h2 className="text-lg font-semibold">Web Assist</h2>
      <p className="text-muted">
        Open chatgpt.com, gemini.google.com or claude.ai above. Copy your prompt, paste it there and
        press Send yourself.
      </p>
      <textarea
        className="rounded-lg bg-surface-2 p-3"
        aria-label="Prompt"
        placeholder="Draft your prompt"
        value={prompt}
        maxLength={10000}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <Button
        disabled={!prompt.trim()}
        onClick={() =>
          void browser.copy(prompt).then(
            () => setStatus('Copied. Paste and send in the page.'),
            () => setStatus('Copy failed')
          )
        }
      >
        Copy prompt
      </Button>
      <Button variant="primary" onClick={() => void capture()}>
        Capture
      </Button>
      <p role="status">{status}</p>
      <textarea
        className="rounded-lg bg-surface-2 p-3"
        rows={5}
        aria-label="Captured Markdown"
        placeholder="Latest reply · editable Markdown"
        value={reply}
        maxLength={30000}
        onChange={(e) => setReply(e.target.value)}
      />
      <Button
        disabled={!reply}
        onClick={() =>
          void browser.copy(reply).then(
            () => setStatus('Markdown copied'),
            () => setStatus('Copy failed')
          )
        }
      >
        Copy Markdown
      </Button>
    </>
  )
}

import { useState } from 'react'
import type { AntigravityStatusResult } from '@jarvis/shared'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

const messages = {
  'signed-in':
    'The selected CLI reported signed in. Model and study tool connection are not enabled.',
  'signed-out': 'The selected CLI reported signed out. Sign in through the official CLI.',
  cancelled: 'Status check cancelled.',
  busy: 'A status check is already running.',
  unavailable: 'Status could not be checked. Verify your installed official CLI in your terminal.'
}

export function AntigravityCard(): React.JSX.Element {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<AntigravityStatusResult | null>(null)
  const check = async (): Promise<void> => {
    setChecking(true)
    setResult(null)
    try {
      setResult(await window.jarvis.checkAntigravityLogin())
    } catch {
      setResult({ kind: 'unavailable' })
    } finally {
      setChecking(false)
    }
  }
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-xl font-semibold">Google Antigravity CLI</h3>
      <p className="text-sm text-muted">
        Optional official account sign-in. No API key or sign-in code enters JARVIS. This is a
        status-only integration; ACP model and study-tool control remain pending.
      </p>
      <ol className="list-decimal pl-5 text-sm">
        <li>Install from the official Google instructions yourself.</li>
        <li>
          In your own terminal run <code>agy login</code> and complete the Google sign-in.
        </li>
        <li>
          Check sign-in below on Windows, or run <code>agy login --status</code> in your terminal.
        </li>
      </ol>
      <p className="text-xs text-muted">
        Select only your trusted installed agy.exe. No model prompt or study data is sent by this
        status check.
      </p>
      <Button onClick={check} disabled={checking || window.jarvis.platform !== 'win32'}>
        Choose CLI and check sign-in
      </Button>
      {result && (
        <p role="status" className="text-sm">
          {messages[result.kind]}
        </p>
      )}
    </Card>
  )
}

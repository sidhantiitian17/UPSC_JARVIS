import { useState } from 'react'
import type { AntigravityStatusResult } from '@jarvis/shared'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

const messages = {
  'signed-in':
    'The selected CLI reported signed in. Connect it in AI accounts and chats above, then choose Antigravity in the agent chat.',
  'signed-out':
    'The selected CLI reported signed out. Sign in via the AI accounts card or run agy login in your own terminal.',
  cancelled: 'Status check cancelled.',
  busy: 'A status check is already running.',
  unavailable: 'Status could not be checked. Verify your installed official CLI in your terminal.'
}

export function AntigravityCard(): React.JSX.Element {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<AntigravityStatusResult | null>(null)
  const supported = window.jarvis.platform === 'win32' || window.jarvis.platform === 'linux'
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
      <p className="text-xs text-muted">Powered by Antigravity</p>
      <p className="text-sm text-muted">
        Optional official account sign-in, offered here in the app. No API key or sign-in code
        enters JARVIS: sign-in uses browser OAuth and the credentials stay in your operating system
        keyring, never entered in JARVIS. To use it, connect Antigravity in AI accounts and chats
        above, run its lock test, switch it on, then choose Antigravity — Powered by Antigravity in
        the agent chat; AI features then run through the agy CLI on your account, and the study
        material they work on goes to Google through Antigravity.
      </p>
      <ol className="list-decimal pl-5 text-sm">
        <li>
          Install the official Antigravity CLI yourself, from the official Google instructions.
        </li>
        <li>
          Sign in via the AI accounts card in this app, or in your own terminal run{' '}
          <code>agy login</code> and complete the Google sign-in in your browser.
        </li>
        <li>
          Use the check-status button below — it works on Windows and on Ubuntu — choosing your
          installed <code>agy.exe</code> on Windows or <code>agy</code> on Linux, or run{' '}
          <code>agy login --status</code> in your terminal.
        </li>
      </ol>
      <p className="text-xs text-muted">
        Select only your trusted installed CLI executable. No model prompt or study data is sent by
        this status check.
        {!supported &&
          ' The check-status button is available on Windows and Linux; on this system, use agy login --status in your terminal.'}
      </p>
      <Button onClick={check} disabled={checking || !supported}>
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

import { useState } from 'react'
import type { TelegramStep } from '@jarvis/shared/src/ipc-ext/telegram'
import type { TelegramStatus } from '../api/telegram'
import { Button } from '../components/ui/button'
import type { Run } from './telegram-card'

const FIELD = 'mt-1 block min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-fg'
const RESTART: TelegramStep = { ok: false, message: 'Restart Jarvis, then try again.' }

function Field({
  label,
  hint,
  ...input
}: {
  label: string
  hint?: string
} & React.InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return (
    <label className="block text-sm">
      {label}
      <input className={FIELD} autoComplete="off" spellCheck={false} required {...input} />
      {hint && <span className="text-muted">{hint}</span>}
    </label>
  )
}

export function SignIn({
  status,
  busy,
  run
}: {
  status: TelegramStatus
  busy: boolean
  run: Run
}): React.JSX.Element {
  const [apiId, setApiId] = useState('')
  const [apiHash, setApiHash] = useState('')
  const [value, setValue] = useState('')
  const [editKeys, setEditKeys] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const submit = (work: () => Promise<TelegramStep | void>) => (event: React.SyntheticEvent) => {
    event.preventDefault()
    setFailed(null)
    void run(async () => {
      const done = await work()
      if (done && !done.ok) setFailed(done.message)
    })
  }
  /** Sends what was typed and empties the field, whatever the answer is. */
  const send = (verb: 'start' | 'code' | 'password'): ReturnType<typeof submit> =>
    submit(async () => {
      const typed = verb === 'password' ? value : value.replace(/[\s()-]/g, '')
      setValue('')
      return window.jarvis.ext?.telegram?.[verb](typed) ?? RESTART
    })

  const cancelSignIn = async (): Promise<TelegramStep> =>
    window.jarvis.ext?.telegram?.cancel() ?? RESTART

  const problem = failed && (
    <p role="alert" className="text-sm text-danger">
      {failed}
    </p>
  )
  const cancel = (
    <Button variant="ghost" disabled={busy} onClick={submit(cancelSignIn)}>
      Cancel
    </Button>
  )

  if (status.account === 'code_sent')
    return (
      <form key="code" className="flex flex-col gap-3" onSubmit={send('code')}>
        {problem}
        <Field
          label="Code from Telegram"
          hint="Telegram sent it to your Telegram app, or by SMS."
          inputMode="numeric"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            Continue
          </Button>
          {cancel}
        </div>
      </form>
    )
  if (status.account === 'password_needed')
    return (
      <form key="password" className="flex flex-col gap-3" onSubmit={send('password')}>
        {problem}
        <Field
          label="Two-step password"
          hint="Your account has one. Jarvis uses it once and does not keep it."
          type="password"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            Sign in
          </Button>
          {cancel}
        </div>
      </form>
    )
  if (!status.keys_saved || editKeys)
    return (
      <form
        key="keys"
        className="flex flex-col gap-3"
        onSubmit={submit(async () => {
          await window.jarvis.secrets.set('telegram_api_id', apiId.trim())
          await window.jarvis.secrets.set('telegram_api_hash', apiHash.trim().toLowerCase())
          setApiId('')
          setApiHash('')
          setEditKeys(false)
        })}
      >
        {problem}
        <p className="text-sm">
          Jarvis reads Telegram through your own account. Open my.telegram.org, sign in, choose “API
          development tools”, and copy the two values here. They are encrypted on this computer.
        </p>
        <Field
          label="API ID"
          inputMode="numeric"
          pattern="\s*[1-9][0-9]*\s*"
          value={apiId}
          onChange={(e) => setApiId(e.target.value)}
        />
        <Field
          label="API hash"
          type="password"
          pattern="\s*[0-9a-fA-F]{32}\s*"
          title="32 letters and digits"
          value={apiHash}
          onChange={(e) => setApiHash(e.target.value)}
        />
        <Button type="submit" variant="primary" className="self-start" disabled={busy}>
          Save encrypted
        </Button>
      </form>
    )
  return (
    <form key="phone" className="flex flex-col gap-3" onSubmit={send('start')}>
      {problem}
      {status.account === 'expired' && (
        <p className="text-sm text-warning">Telegram ended the last sign-in. Sign in again.</p>
      )}
      <p className="text-sm">
        Jarvis only reads: it never joins, posts or messages anyone, and it goes slowly to respect
        Telegram’s limits. Telegram may still restrict accounts that use other apps, so you may
        prefer an account that is not your main one.
      </p>
      <Field
        label="Phone number"
        hint="With + and the country code, for example +91…. Jarvis does not keep it."
        type="tel"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          Send me a code
        </Button>
        <Button variant="ghost" onClick={() => setEditKeys(true)}>
          Change API values
        </Button>
      </div>
    </form>
  )
}

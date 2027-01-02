import { useCallback, useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useAgent } from './agent-context'

type Schemas = components['schemas']
type Plans = Schemas['OwnPlansOut']
type Plan = Schemas['OwnPlanOut']

const field = 'min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm'
const LOGIN: Record<Plan['login'], string> = {
  plan: 'Signed in',
  billed: 'Signed in, but billed by use',
  out: 'Signed out',
  unknown: 'Sign-in not known'
}

const problem = (e: unknown): string => {
  const detail = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? detail : 'That did not work. Nothing was changed.'
}

/** The owner's own Claude, ChatGPT and Google plans, each through the company's own program. */
export function OwnPlansCard(): React.JSX.Element {
  const { refresh } = useAgent()
  const [plans, setPlans] = useState<Plan[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      setPlans((await api<Plans>('GET', '/agent/plans')).plans)
      setSaid(null)
    } catch (e) {
      setSaid(problem(e))
    }
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    void load()
  }, [load])

  const work = async (job: () => Promise<string | null>): Promise<void> => {
    setBusy(true)
    setSaid(null)
    try {
      setSaid(await job())
    } catch (e) {
      setSaid(problem(e))
    } finally {
      setBusy(false)
    }
    await refresh()
  }
  const change = (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): void =>
    void work(async () => {
      setPlans((await api<Plans>(method, `/agent/plans/${path}`, body)).plans)
      return null
    })
  const signIn = (plan: Plan): void =>
    void work(async () => {
      const { opened } = await api<Schemas['OwnPlanSignInOut']>(
        'POST',
        `/agent/plans/${plan.id}/sign-in`
      )
      return opened
        ? `${plan.program} opened its own sign-in. Finish there, then press Check again.`
        : `Type “${plan.sign_in_command}” in a terminal, sign in there, then press Check again.`
    })

  const showUsage = (plan: Plan): void =>
    void work(async () => {
      const { buckets } = await api<Schemas['OwnPlanUsageOut']>(
        'POST',
        `/agent/plans/${plan.id}/usage`
      )
      if (!buckets.length) return `${plan.program} reported no usage limits.`
      const lines = buckets.map(
        (bucket) =>
          `${bucket.id}: ${bucket.remaining_percent}% left${bucket.reset_time ? `, resets ${new Date(bucket.reset_time).toLocaleString()}` : ''}`
      )
      return `What is left of your ${plan.title} plan — ${lines.join('; ')}.`
    })

  const runCheck = (plan: Plan): void =>
    void work(async () => {
      try {
        setPlans((await api<Plans>('POST', `/agent/plans/${plan.id}/check`)).plans)
      } catch (e) {
        await load() // an earlier test counts no more, and the plan is off
        throw e
      }
      return `The lock test is done. ${plan.program} stays off until you switch it on.`
    })

  return (
    <Card className="flex flex-col gap-4">
      <h3 className="text-xl font-semibold">Connect your AI account</h3>
      <p className="max-w-prose text-sm text-muted">
        Google Antigravity is this app’s AI brain — Powered by Antigravity. Connect it with one
        click and sign in with your own Google account; your password never comes here. This app
        sets no daily AI limit: usage is yours, on your account.
      </p>
      {plans === null && !said && (
        <p role="status" className="text-sm text-muted">
          Loading AI accounts…
        </p>
      )}
      {plans === null && said && (
        <Button className="self-start" disabled={busy} onClick={() => void load()}>
          Try again
        </Button>
      )}
      <ul className="flex flex-col gap-3">
        {plans?.map((plan) => (
          <PlanRow
            key={`${plan.id}${plan.path ?? plan.found ?? ''}${plan.model ?? ''}`}
            plan={plan}
            busy={busy}
            change={change}
            signIn={() => signIn(plan)}
            showUsage={() => showUsage(plan)}
            runCheck={() => runCheck(plan)}
          />
        ))}
      </ul>
      {said && (
        <p role="status" className="text-sm">
          {said}
        </p>
      )}
    </Card>
  )
}

/** Only for a program that works as an agent of its own. It is off until the owner switches it on here. */
function LockTest({
  plan,
  busy,
  run,
  turn
}: {
  plan: Plan
  busy: boolean
  run: () => void
  turn: (on: boolean) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <p>
        {plan.checked
          ? `Lock test done: ${plan.program} tried its own tools, and each try was blocked. The test is needed again after ${plan.program} updates.`
          : `${plan.program} has its own tools for files and commands. This app locks them, so that it should use only this app’s actions. The lock test asks ${plan.program} to read and write files made for the test, inside and outside its empty folder, and to run a command. It uses a little of your plan, and this app sends no study data in it.`}
      </p>
      <Button className="self-start" disabled={busy} onClick={run}>
        {plan.checked ? 'Run the lock test again' : 'Run the lock test'}
      </Button>
      {plan.checked && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={plan.on}
            disabled={busy}
            onChange={(event) => turn(event.target.checked)}
          />
          <span className="flex flex-col gap-1">
            <span className="font-medium">Use {plan.program} in this app</span>
            <span>
              This app cannot see every file {plan.program} reads. It works in an empty folder, but
              it runs with your rights on this PC. If it opens a file without reporting it, this app
              does not notice, and what it read may go to {plan.company}.
            </span>
          </span>
        </label>
      )}
    </div>
  )
}

function AddSecond({
  plan,
  busy,
  change
}: {
  plan: Plan
  busy: boolean
  change: (method: 'POST', path: string, body: unknown) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  if (!open)
    return (
      <Button className="self-start" disabled={busy} onClick={() => setOpen(true)}>
        Add a second {plan.title} account
      </Button>
    )
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault()
        change('POST', `${plan.id}/second`, { name: name.trim() })
      }}
    >
      <p>
        For example, one for work and one of your own. It needs its own {plan.title} plan, and you
        choose which account to use. It is not a way round a plan’s limits: when one is used up, the
        app never moves to the other by itself.
      </p>
      <label className="flex flex-col gap-1">
        Your name for this account
        <input
          className={field}
          value={name}
          maxLength={40}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !name.trim()}>
          Add account
        </Button>
        <Button onClick={() => setOpen(false)}>Not now</Button>
      </div>
    </form>
  )
}

function PlanRow({
  plan,
  busy,
  change,
  signIn,
  showUsage,
  runCheck
}: {
  plan: Plan
  busy: boolean
  change: (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => void
  signIn: () => void
  showUsage: () => void
  runCheck: () => void
}): React.JSX.Element {
  const [path, setPath] = useState(plan.found ?? '')
  const [model, setModel] = useState(plan.model ?? '')
  const [choosing, setChoosing] = useState(false)
  const second = plan.name !== null
  const google = plan.id === 'google'
  const label = second ? `${plan.title}, ${plan.name}` : google ? 'Google Antigravity' : plan.title
  const connect = (where: string): void =>
    change('POST', `${plan.id}/connect`, { path: where.trim() || null })
  const chooseFile = async (): Promise<void> => {
    const picked = await window.jarvis.pickAgy?.().catch(() => null)
    if (picked) connect(picked)
  }

  return (
    <li
      aria-label={label}
      className="flex flex-col gap-3 rounded-lg border border-line p-3 text-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-base font-semibold">{label}</h4>
        <span className={plan.path && plan.login !== 'plan' ? 'text-danger' : 'text-muted'}>
          {plan.path
            ? `${LOGIN[plan.login]}, ${plan.program}${plan.version ? ` ${plan.version}` : ''}`
            : 'Not connected'}
        </span>
      </div>
      {plan.id === 'google' && <p className="text-xs text-muted">Powered by Antigravity</p>}
      {plan.path ? (
        <>
          <p className="break-all text-muted">{plan.path}</p>
          {plan.problem && <p>{plan.problem}</p>}
          {plan.agent ? (
            plan.login === 'plan' && (
              <LockTest
                plan={plan}
                busy={busy}
                run={runCheck}
                turn={(on) => change('PUT', `${plan.id}/on`, { on })}
              />
            )
          ) : (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                change('PUT', `${plan.id}/model`, { model: model.trim() || null })
              }}
            >
              <label className="flex flex-col gap-1">
                Model
                <input
                  className={field}
                  value={model}
                  maxLength={80}
                  placeholder="The plan’s usual model"
                  onChange={(event) => setModel(event.target.value)}
                />
              </label>
              <Button type="submit" disabled={busy || model.trim() === (plan.model ?? '')}>
                Save model
              </Button>
            </form>
          )}
          <div className="flex flex-wrap gap-2">
            {plan.login !== 'plan' && (
              <Button disabled={busy} onClick={signIn}>
                Sign in to {google ? 'Antigravity' : plan.title}
              </Button>
            )}
            <Button disabled={busy} onClick={() => connect(plan.path ?? '')}>
              Check again
            </Button>
            {plan.id === 'google' && plan.login === 'plan' && (
              <Button disabled={busy} onClick={showUsage}>
                What is left of my plan
              </Button>
            )}
            <Button disabled={busy} onClick={() => change('DELETE', plan.id)}>
              {second ? 'Sign out and remove' : 'Remove from this app'}
            </Button>
          </div>
          {second ? (
            <p className="text-muted">
              This account has its own sign-in folder on this PC. Removing it signs the account out
              and deletes that folder. Your first account stays as it is.
            </p>
          ) : (
            <p className="text-muted">
              Removing it here does not sign you out. For that, type “{plan.sign_out_command}” in a
              terminal.
            </p>
          )}
          {plan.can_add_second && <AddSecond plan={plan} busy={busy} change={change} />}
        </>
      ) : google ? (
        <div className="flex flex-col gap-3">
          <p>
            {plan.found
              ? `Antigravity was found on this computer (${plan.found}). One click connects it and checks whether you are signed in.`
              : 'One click looks for the official Antigravity CLI (agy) on this computer and connects it. If it is not found, install it from Google and press Connect again.'}
          </p>
          <p className="text-muted">
            When Antigravity is switched on as the app’s AI brain, your study material — the
            questions, answers and passages an AI feature works on — goes to Google through
            Antigravity on your own Google account. Nothing is sent to another AI instead, and
            switching it off here stops that.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button className="self-start" disabled={busy} onClick={() => connect('')}>
              Connect Antigravity
            </Button>
            {!plan.found && (
              <a
                className="self-center underline"
                href={plan.install_page}
                target="_blank"
                rel="noopener noreferrer"
              >
                How to install Antigravity
              </a>
            )}
          </div>
          {!choosing ? (
            <Button className="self-start" disabled={busy} onClick={() => setChoosing(true)}>
              Choose the agy file yourself
            </Button>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                connect(path)
              }}
            >
              <p className="text-muted">
                Only needed if Connect does not find it. Choose the official agy program you
                installed.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => void chooseFile()}>
                  Choose file…
                </Button>
              </div>
              <label className="flex flex-col gap-1">
                Program
                <input
                  className={field}
                  value={path}
                  maxLength={1000}
                  onChange={(event) => setPath(event.target.value)}
                />
              </label>
              <Button type="submit" className="self-start" disabled={busy || !path.trim()}>
                Connect with this file
              </Button>
            </form>
          )}
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            connect(path)
          }}
        >
          <p>
            {plan.found
              ? `${plan.program} was found on this computer. Connecting starts it to ask for its version and whether you are signed in.`
              : `${plan.program} was not found. Install it yourself from ${plan.company}, or give the place of its program.`}
          </p>
          {!plan.found && (
            <a
              className="self-start underline"
              href={plan.install_page}
              target="_blank"
              rel="noopener noreferrer"
            >
              How to install {plan.program}
            </a>
          )}
          <label className="flex flex-col gap-1">
            Program
            <input
              className={field}
              value={path}
              maxLength={1000}
              onChange={(event) => setPath(event.target.value)}
            />
          </label>
          <Button type="submit" className="self-start" disabled={busy || !path.trim()}>
            Connect {plan.title}
          </Button>
        </form>
      )}
    </li>
  )
}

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

/** The owner's own Claude and ChatGPT plans, each through the company's own program. */
export function OwnPlansCard(): React.JSX.Element {
  const { refresh } = useAgent()
  const [plans, setPlans] = useState<Plan[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      setPlans((await api<Plans>('GET', '/agent/plans')).plans)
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

  return (
    <Card className="flex flex-col gap-4">
      <h3 className="text-xl font-semibold">My AI plans</h3>
      <p className="max-w-prose text-sm text-muted">
        Use the Claude or ChatGPT plan you already have. You sign in inside each company’s own
        program, so your password never comes here, and the two can use different email addresses.
        After this, choose the plan under Agent settings or in a chat.
      </p>
      <ul className="flex flex-col gap-3">
        {plans?.map((plan) => (
          <PlanRow
            key={`${plan.id}${plan.path ?? plan.found ?? ''}${plan.model ?? ''}`}
            plan={plan}
            busy={busy}
            change={change}
            signIn={() => signIn(plan)}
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

function PlanRow({
  plan,
  busy,
  change,
  signIn
}: {
  plan: Plan
  busy: boolean
  change: (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => void
  signIn: () => void
}): React.JSX.Element {
  const [path, setPath] = useState(plan.found ?? '')
  const [model, setModel] = useState(plan.model ?? '')
  const connect = (where: string): void =>
    change('POST', `${plan.id}/connect`, { path: where.trim() })

  return (
    <li
      aria-label={plan.title}
      className="flex flex-col gap-3 rounded-lg border border-line p-3 text-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-base font-semibold">{plan.title}</h4>
        <span className={plan.path && plan.login !== 'plan' ? 'text-danger' : 'text-muted'}>
          {plan.path
            ? `${LOGIN[plan.login]}, ${plan.program}${plan.version ? ` ${plan.version}` : ''}`
            : 'Not connected'}
        </span>
      </div>
      {plan.path ? (
        <>
          <p className="break-all text-muted">{plan.path}</p>
          {plan.problem && <p>{plan.problem}</p>}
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
          <div className="flex flex-wrap gap-2">
            {plan.login !== 'plan' && (
              <Button disabled={busy} onClick={signIn}>
                Sign in to {plan.title}
              </Button>
            )}
            <Button disabled={busy} onClick={() => connect(plan.path ?? '')}>
              Check again
            </Button>
            <Button disabled={busy} onClick={() => change('DELETE', plan.id)}>
              Remove from this app
            </Button>
          </div>
          <p className="text-muted">
            Removing it here does not sign you out. For that, type “{plan.sign_out_command}” in a
            terminal.
          </p>
        </>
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

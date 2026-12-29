import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ApiMethod, components } from '@jarvis/shared'
import { useAgent } from '../agent/agent-context'
import { ownPlans } from '../agent/engines'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useModHost } from '../mods/mod-host-context'

type Schemas = components['schemas']
type View = Schemas['UpgradesView']
type Job = Schemas['JobView']
type Config = Required<Omit<Schemas['Config'], 'native_model'>> & {
  native_model?: Schemas['Config']['native_model']
  allow_local_mods?: boolean
  allow_router_mods?: boolean
}
type Act = (method: ApiMethod, path: string, body?: unknown) => Promise<boolean>

const POLL_MS = 1500
const ENGINES: [Config['engine'], string][] = [
  ['off', 'Not chosen'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key'],
  ['local', 'Local model on this PC']
]
const STATE_WORDS: Record<Job['state'], string> = {
  draft: 'Not started',
  running: 'Being built',
  ready: 'Ready in Mods',
  review: 'Read the diff',
  checking: 'Checks are running',
  checked: 'Checks passed',
  checks_failed: 'Checks failed',
  applied: 'Applied',
  rolled_back: 'Rolled back',
  failed: 'Failed',
  cancelled: 'Cancelled'
}
const field = 'block min-h-10 rounded-lg border border-line bg-app-bg px-3'

function problem(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string' ? detail : 'That did not work. Check the list and try again.'
}

/** Fetched when opened, so the taps below it always carry the digest of a diff that was shown. */
function Diff({ job }: { job: Job }): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api<Schemas['UpgradeDiffOut']>('GET', `/upgrades/${job.id}/diff`).then(
      (found) => live && setText(found.diff),
      (e: unknown) => live && setError(problem(e))
    )
    return () => {
      live = false
    }
  }, [job.id, job.diff_digest])
  if (error)
    return (
      <p role="alert" className="text-sm text-danger">
        {error}
      </p>
    )
  return (
    <pre
      tabIndex={0}
      aria-label={`Diff for ${job.requirement}`}
      className="max-h-96 overflow-auto rounded-lg border border-line bg-app-bg p-3 text-xs"
    >
      {text ?? 'Loading…'}
    </pre>
  )
}

function Request({
  job,
  busy,
  act,
  builder,
  sourceBlocked
}: {
  job: Job
  busy: boolean
  act: Act
  builder: string
  sourceBlocked: boolean
}): React.JSX.Element {
  const navigate = useNavigate()
  const { refresh } = useModHost()
  const [open, setOpen] = useState<string | null>(null)
  const [asking, setAsking] = useState<Job['plan'] | null>(null)
  const shown = open !== null && open === job.diff_digest
  const working = job.state === 'running' || job.state === 'checking'
  const path = `/upgrades/${job.id}`
  const tap = (step: string, digest: string): void =>
    void act('POST', `${path}/${step}`, { digest, confirmed: true })

  return (
    <li>
      <section
        aria-label={job.requirement}
        className="flex flex-col gap-3 rounded-lg border border-line p-3"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold wrap-anywhere">{job.requirement}</h3>
          <span className="text-sm">{STATE_WORDS[job.state]}</span>
        </div>
        <p className="text-sm text-muted">
          {job.kind === 'source'
            ? 'Change to the app source'
            : job.mod_id
              ? `Change to the mod ${job.mod_id}`
              : 'New mod'}
          {job.refused > 0 && ` · ${job.refused} attempts outside its folder or tools refused`}
        </p>
        {job.steps > 0 && (
          <div className="flex flex-col gap-1">
            <progress aria-label="Steps used" className="h-2 w-full" />
            <p className="text-xs text-muted">{`Step ${job.steps} (limit ${job.max_steps})`}</p>
          </div>
        )}
        {job.message && (
          <p role={working ? 'status' : undefined} className="text-sm wrap-anywhere">
            {job.message}
          </p>
        )}
        {job.files.length > 0 && (
          <p className="text-sm text-muted wrap-anywhere">Files: {job.files.join(', ')}</p>
        )}
        {job.checks.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {job.checks.map((check) => (
              <li key={check.name}>
                {check.name}: {check.passed ? 'passed' : 'failed'}
                {check.output && (
                  <pre
                    tabIndex={0}
                    aria-label={`Output of ${check.name}`}
                    className="mt-1 max-h-60 overflow-auto rounded-lg border border-line bg-app-bg p-3 text-xs"
                  >
                    {check.output}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
        {shown && <Diff job={job} />}
        {shown && !sourceBlocked && ['review', 'checks_failed'].includes(job.state) && (
          <p className="text-sm text-muted">
            Run checks runs this changed code on your PC with your own rights, not in a sandbox.
            Read the diff first.
          </p>
        )}
        {asking && (
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-3">
            <p className="text-sm wrap-anywhere">{asking.text}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  setAsking(null)
                  tap('start', asking.digest)
                }}
              >
                Yes, start {builder}
              </Button>
              <Button onClick={() => setAsking(null)}>Not now</Button>
            </div>
          </div>
        )}
        {job.plan.problem && (
          <p className="text-sm text-muted">Cannot start yet: {job.plan.problem}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {working && (
            <Button variant="danger" onClick={() => void act('POST', `${path}/cancel`)}>
              Cancel
            </Button>
          )}
          {job.state === 'ready' && (
            <Button variant="primary" onClick={() => void refresh().then(() => navigate('/mods'))}>
              Open Mods to install
            </Button>
          )}
          {job.diff_digest && (
            <Button onClick={() => setOpen(shown ? null : (job.diff_digest ?? null))}>
              {shown ? 'Hide diff' : 'Show diff'}
            </Button>
          )}
          {shown &&
            !sourceBlocked &&
            job.diff_digest &&
            ['review', 'checks_failed'].includes(job.state) && (
              <Button disabled={busy} onClick={() => tap('checks', job.diff_digest as string)}>
                Run checks
              </Button>
            )}
          {shown && !sourceBlocked && job.diff_digest && job.state === 'checked' && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => tap('apply', job.diff_digest as string)}
            >
              Apply to the app
            </Button>
          )}
          {!sourceBlocked && job.state === 'applied' && job.diff_digest && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => tap('rollback', job.diff_digest as string)}
            >
              Roll back
            </Button>
          )}
          {job.startable && !asking && (
            <Button
              disabled={busy || job.plan.problem !== null}
              onClick={() => setAsking(job.plan)}
              variant={job.state === 'draft' ? 'primary' : 'secondary'}
            >
              {job.state === 'draft' ? 'Start…' : 'Build again…'}
            </Button>
          )}
          {!working && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void act('DELETE', job.state === 'applied' ? `${path}?keep_applied=true` : path)
              }
            >
              {job.state === 'applied' ? 'Keep the change and remove this entry' : 'Remove'}
            </Button>
          )}
        </div>
      </section>
    </li>
  )
}

export default function AppUpgrades(): React.JSX.Element | null {
  const { state: agent } = useAgent()
  const { view: mods } = useModHost()
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [target, setTarget] = useState('new')

  const load = useCallback(async () => {
    try {
      setView(await api<View>('GET', '/upgrades'))
    } catch (e) {
      setError(problem(e))
    }
  }, [])
  // The agent's card can add or start a request, so look again after each agent step.
  const lastStep = agent?.log[0]?.id
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the reply arrives
    void load()
  }, [load, lastStep])
  const running = view?.busy ?? false
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => void load(), POLL_MS)
    return () => window.clearInterval(id)
  }, [running, load])

  const act: Act = async (method, path, body) => {
    setBusy(true)
    setError(null)
    try {
      setView(await api<View>(method, path, body))
      return true
    } catch (e) {
      setError(problem(e))
      await load()
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!view) return error ? <p role="alert">{error}</p> : null
  const config = view.config as Config
  const locked = busy || running
  const withPlan = view.builder !== 'OpenCode'
  const native = view.native_models.find((model) => model.id === config.native_model)
  const choice =
    target === 'source' && (native || !config.developer_mode || view.source_problem !== null)
      ? 'new'
      : target

  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <h2 className="text-xl font-semibold">App upgrades</h2>
      <p className="text-sm text-muted">
        Ask for a feature here or in the chat.{' '}
        {withPlan
          ? `Your ${view.builder} plan writes it as a mod.`
          : 'OpenCode, a separate tool on your PC, builds it.'}{' '}
        Nothing starts and nothing changes in the app without your tap.
      </p>
      {!withPlan && (
        <p className="text-sm wrap-anywhere">
          {view.installed ? `OpenCode found: ${view.program}` : view.install_hint}{' '}
          {!view.installed && (
            <Button className="mt-2" onClick={() => void load()}>
              Check again
            </Button>
          )}
        </p>
      )}
      <label className="text-sm">
        AI that builds it
        <select
          className={field}
          value={native?.id ?? config.engine}
          disabled={locked}
          onChange={(e) => {
            const free = view.native_models.find((model) => model.id === e.target.value)
            void act('PUT', '/upgrades/config', {
              ...config,
              native_model: free?.id ?? null,
              engine: free ? config.engine : e.target.value
            })
          }}
        >
          {[...ENGINES, ...ownPlans(agent)].map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
          <optgroup label="OpenCode’s own free models">
            {view.native_models.map(({ id, title }) => (
              <option key={id} value={id}>
                {title} (free, no key)
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <p className="text-sm text-muted">
        {view.engine_problem ?? (view.destination ? `Selected model: ${view.destination}.` : null)}
      </p>
      {native && (
        <p className="text-sm">
          Your bot or you write the request, and OpenCode’s model writes the mod. It needs OpenCode
          2 and no account. The request goes to OpenCode and the AI company that runs the model, so
          keep private details out of it. When OpenCode’s free limit is used up, it stops; no paid
          model takes over.
        </p>
      )}
      {!withPlan && !native && (
        <>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={config.allow_local_mods === true}
              disabled={locked || (config.engine !== 'local' && config.allow_local_mods !== true)}
              onChange={(e) =>
                void act('PUT', '/upgrades/config', {
                  ...config,
                  allow_local_mods: e.target.checked
                })
              }
            />
            <span>
              Allow local mod generation using my installed OpenCode and exact local model. This is
              not an operating-system sandbox. Each request still needs a separate confirmation.
              Generated mods remain unexecuted until you install and Allow them.
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={config.allow_router_mods === true}
              disabled={locked || (config.engine !== 'router' && config.allow_router_mods !== true)}
              onChange={(e) =>
                void act('PUT', '/upgrades/config', {
                  ...config,
                  allow_router_mods: e.target.checked
                })
              }
            />
            <span>
              Allow my explicitly configured router for mod generation. Requests may be sent onward
              to other AI providers. Each run needs its own confirmation; the installed CLI is not
              an operating-system sandbox. Only the selected router key is provided to the run.
            </span>
          </label>
        </>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={config.developer_mode}
          disabled={locked || (view.source_problem !== null && !config.developer_mode)}
          onChange={(e) =>
            void act('PUT', '/upgrades/config', { ...config, developer_mode: e.target.checked })
          }
        />
        <span>
          Developer mode: also allow changes to the app’s own source, after you read the diff and
          the checks pass.{view.source_problem && ` ${view.source_problem}`}
        </span>
      </label>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void act('POST', '/upgrades', {
            requirement: text.trim(),
            kind: choice === 'source' ? 'source' : 'mod',
            mod_id: choice.startsWith('mod:') ? choice.slice(4) : null
          }).then((ok) => ok && setText(''))
        }}
      >
        <label className="text-sm">
          What should the app do?
          <textarea
            value={text}
            maxLength={2000}
            rows={3}
            onChange={(e) => setText(e.target.value)}
            className="block w-full rounded-lg border border-line bg-app-bg p-3"
          />
        </label>
        <label className="text-sm">
          Build it as
          <select className={field} value={choice} onChange={(e) => setTarget(e.target.value)}>
            <option value="new">A new mod</option>
            {mods?.mods.map((mod) => (
              <option key={mod.id} value={`mod:${mod.id}`}>
                A change to {mod.manifest?.name ?? mod.id}
              </option>
            ))}
            {!native && config.developer_mode && view.source_problem === null && (
              <option value="source">A change to the app’s source</option>
            )}
          </select>
        </label>
        <Button type="submit" className="self-start" disabled={busy || text.trim().length < 5}>
          Add request
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {view.jobs.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="App change requests">
          {view.jobs.map((job) => (
            <Request
              key={job.id}
              job={job}
              busy={locked}
              act={act}
              builder={view.builder}
              sourceBlocked={view.source_problem !== null}
            />
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">
        {withPlan
          ? 'The company’s program runs as a normal program under your account, with its own tools off. It only returns text; this app writes and checks the files of the mod.'
          : 'OpenCode runs as a normal program under your account. The app supplies a temporary mod room, file-only tool policy and, only for your own router, its key. There is no operating-system sandbox around it and its own network use is not filtered.'}
      </p>
    </Card>
  )
}

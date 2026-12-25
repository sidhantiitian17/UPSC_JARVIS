import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ApiMethod, components } from '@jarvis/shared'
import { useAgent } from '../agent/agent-context'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useModHost } from '../mods/mod-host-context'

type Schemas = components['schemas']
type View = Schemas['UpgradesView']
type Job = Schemas['JobView']
type Config = Required<Schemas['Config']>
type Act = (method: ApiMethod, path: string, body?: unknown) => Promise<boolean>

const POLL_MS = 1500
const ENGINES: [Config['engine'], string][] = [
  ['off', 'Not chosen'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key'],
  ['local', 'Local model on this PC']
]
const NATIVE_MODELS: [NonNullable<Config['native_model']>, string][] = [
  ['opencode/deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash (native preview)'],
  ['opencode/hy4-flash-free', 'Hy4.1 Flash (native preview)']
]
const STATE_WORDS: Record<Job['state'], string> = {
  draft: 'Not started',
  running: 'OpenCode is working',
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
  nativePreview
}: {
  job: Job
  busy: boolean
  act: Act
  nativePreview: boolean
}): React.JSX.Element {
  const navigate = useNavigate()
  const { refresh } = useModHost()
  const [open, setOpen] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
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
          {job.steps > 0 && ` · ${job.steps} file steps`}
          {job.refused > 0 && ` · ${job.refused} attempts outside its folder or tools refused`}
        </p>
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
        {shown && ['review', 'checks_failed'].includes(job.state) && (
          <p className="text-sm text-muted">
            Run checks runs this changed code on your PC with your own rights, not in a sandbox.
            Read the diff first.
          </p>
        )}
        {nativePreview && job.startable && (
          <p className="text-sm text-muted wrap-anywhere">{job.plan.text}</p>
        )}
        {asking && !nativePreview && !job.plan.problem && (
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-3">
            <p className="text-sm wrap-anywhere">{job.plan.text}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  setAsking(false)
                  tap('start', job.plan.digest)
                }}
              >
                Yes, start OpenCode
              </Button>
              <Button onClick={() => setAsking(false)}>Not now</Button>
            </div>
          </div>
        )}
        {job.startable && job.plan.problem && (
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
          {shown && job.diff_digest && ['review', 'checks_failed'].includes(job.state) && (
            <Button disabled={busy} onClick={() => tap('checks', job.diff_digest as string)}>
              Run checks
            </Button>
          )}
          {shown && job.diff_digest && job.state === 'checked' && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => tap('apply', job.diff_digest as string)}
            >
              Apply to the app
            </Button>
          )}
          {job.state === 'applied' && job.diff_digest && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => tap('rollback', job.diff_digest as string)}
            >
              Roll back
            </Button>
          )}
          {job.startable && (!asking || nativePreview || job.plan.problem) && (
            <Button
              disabled={busy || nativePreview || job.plan.problem !== null}
              onClick={() => setAsking(true)}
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
  const native = config.native_model != null
  const preview = view.native_preview
  const choice = native || (target === 'source' && !config.developer_mode) ? 'new' : target

  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <h2 className="text-xl font-semibold">App upgrades</h2>
      <p className="text-sm text-muted">
        Ask for a feature here or in the chat. OpenCode, a separate tool on your PC, builds it.
        Nothing starts and nothing changes in the app without your tap.
      </p>
      <p className="text-sm wrap-anywhere">
        {view.installed ? `OpenCode found: ${view.program}` : view.install_hint}{' '}
        {!view.installed && (
          <Button className="mt-2" onClick={() => void load()}>
            Check again
          </Button>
        )}
      </p>
      <label className="text-sm">
        OpenCode model source
        <select
          className={field}
          value={config.native_model ?? ''}
          disabled={locked}
          onChange={(e) =>
            void act('PUT', '/upgrades/config', { ...config, native_model: e.target.value || null })
          }
        >
          <option value="">Use my configured JARVIS route</option>
          {NATIVE_MODELS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {native && (
        <section
          aria-label="Native OpenCode preview"
          className="flex flex-col gap-2 rounded-lg border border-line bg-surface-2 p-3 text-sm"
        >
          <h3 className="font-semibold">Native model selection is preview only</h3>
          <p>Selected model: {config.native_model}. No automatic fallback to your JARVIS route.</p>
          {preview ? (
            <>
              <p>Proposed destination: {preview.destination}</p>
              <p>
                Candidate CLI {preview.candidate_cli_version} — not verified for native dispatch.
              </p>
              <p>Allowed native calls: {preview.allowed_calls}. No live quota check.</p>
              <p>{preview.disclosure}</p>
              <p className="text-xs text-muted wrap-anywhere">
                Terms: {preview.terms_url}
                <br />
                Model catalogue: {preview.catalog_url}
              </p>
            </>
          ) : (
            <p>Native model details are unavailable. Dispatch is disabled.</p>
          )}
          <p>
            Selecting a model is not permission to send data. No CLI or model starts from this
            preview. Choose the configured route explicitly to return to the existing workflow.
          </p>
        </section>
      )}
      <label className="text-sm">
        AI for OpenCode
        <select
          className={field}
          value={config.engine}
          disabled={locked || native}
          onChange={(e) =>
            void act('PUT', '/upgrades/config', { ...config, engine: e.target.value })
          }
        >
          {ENGINES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted">
        {native
          ? (preview?.problem ?? 'Native model dispatch is disabled.')
          : view.destination
            ? `Requests go to ${view.destination}.`
            : view.engine_problem}
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={config.developer_mode}
          disabled={locked || native || (view.source_problem !== null && !config.developer_mode)}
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
            {!native &&
              mods?.mods.map((mod) => (
                <option key={mod.id} value={`mod:${mod.id}`}>
                  A change to {mod.manifest?.name ?? mod.id}
                </option>
              ))}
            {!native && config.developer_mode && (
              <option value="source">A change to the app’s source</option>
            )}
          </select>
        </label>
        <Button type="submit" className="self-start" disabled={busy || text.trim().length < 5}>
          {native ? 'Save local preview' : 'Add request'}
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
            <Request key={job.id} job={job} busy={locked} act={act} nativePreview={native} />
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">
        For the existing configured route, OpenCode runs as a normal program under your account. The
        app gives it an empty folder, one AI key and no shell or web tools, but there is no
        operating-system sandbox around it and its own network use is not filtered.
      </p>
    </Card>
  )
}

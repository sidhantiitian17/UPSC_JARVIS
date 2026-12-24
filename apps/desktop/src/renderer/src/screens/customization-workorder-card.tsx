import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type CodeProvider = 'opencode' | 'antigravity'
type Request = components['schemas']['CustomizationRequest'] & { provider?: CodeProvider }
type WorkOrder = components['schemas']['CustomizationWorkOrder'] & { provider?: CodeProvider }

const areas: Request['area'][] = [
  'reader',
  'revision',
  'pyq',
  'mains',
  'planner',
  'current-affairs',
  'coach',
  'appearance'
]

export function CustomizationWorkOrderCard(): React.JSX.Element {
  const [provider, setProvider] = useState<CodeProvider>('opencode')
  const [area, setArea] = useState<Request['area']>('reader')
  const [requirement, setRequirement] = useState('')
  const [commit, setCommit] = useState('')
  const [preview, setPreview] = useState<WorkOrder | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const generation = useRef(0)
  const valid = requirement.trim().length > 0 && /^[a-f0-9]{40}$/.test(commit.trim())
  const clear = (): void => {
    generation.current++
    setPreview(null)
    setPending(false)
    setError(false)
  }
  const prepare = async (): Promise<void> => {
    if (!valid) return
    const current = ++generation.current
    setPending(true)
    setPreview(null)
    setError(false)
    try {
      const result = await api<WorkOrder>('POST', '/study-agent/customization/preview', {
        area,
        provider,
        requirement: requirement.trim(),
        base_commit: commit.trim()
      } satisfies Request)
      if (generation.current === current) {
        if (
          (result.provider ?? 'opencode') !== provider ||
          result.area !== area ||
          result.requirement !== requirement.trim() ||
          result.base_commit !== commit.trim()
        ) {
          setError(true)
          return
        }
        setPreview(result)
      }
    } catch {
      if (generation.current === current) setError(true)
    } finally {
      if (generation.current === current) setPending(false)
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-xl font-semibold">Customize with OpenCode or Antigravity</h3>
      <p className="text-sm text-muted">
        Manual code-only handoff. Prepare a work order for independent review in an isolated
        environment. JARVIS does not run either coding agent, create a GitHub branch, modify itself
        or send study history. Windows isolated execution is not enabled.
      </p>
      <label className="flex flex-col gap-1 text-sm">
        Coding provider
        <select
          className="rounded border border-line bg-app-bg p-2"
          value={provider}
          onChange={(e) => {
            clear()
            setProvider(e.currentTarget.value as CodeProvider)
          }}
        >
          <option value="opencode">OpenCode</option>
          <option value="antigravity">Google Antigravity</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Customization area
        <select
          value={area}
          className="rounded border border-line bg-app-bg p-2"
          onChange={(e) => {
            clear()
            setArea(e.currentTarget.value as Request['area'])
          }}
        >
          {areas.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Feature request
        <textarea
          value={requirement}
          maxLength={2000}
          rows={3}
          placeholder="Describe a code change; do not include secrets or private study material."
          className="rounded border border-line bg-app-bg p-2"
          onChange={(e) => {
            clear()
            setRequirement(e.currentTarget.value)
          }}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Reviewed base commit
        <input
          value={commit}
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          placeholder="40-character Git commit SHA"
          className="rounded border border-line bg-app-bg p-2"
          onChange={(e) => {
            clear()
            setCommit(e.currentTarget.value)
          }}
        />
      </label>
      <p className="text-xs text-muted">
        The preview does not verify that the commit exists. Verify the source revision
        independently.
      </p>
      <Button disabled={!valid || pending} onClick={prepare}>
        Prepare work order
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          Could not prepare a local preview.
        </p>
      )}
      {preview && (
        <label className="flex flex-col gap-1 text-sm">
          Copyable work order
          <textarea
            readOnly
            aria-label="Copyable work order"
            value={JSON.stringify(preview, null, 2)}
            rows={9}
            className="rounded border border-line bg-app-bg p-2 font-mono text-xs"
          />
          Review this exact text before copying it to an isolated coding environment.
        </label>
      )}
    </Card>
  )
}

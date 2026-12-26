import { useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { AGENT_SUGGESTIONS_EN } from '../i18n/screens/agent-suggestions'
import { SilencedSuggestions, SuggestionChoices } from './agent-suggestion-settings'
import { useAgent, type AgentPreferences, type AgentState } from './agent-context'

const ENGINES: [AgentPreferences['engine'], string][] = [
  ['off', 'No AI, fixed rules only'],
  ['local', 'Local model on this PC'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key']
]
const field = 'block min-h-10 rounded-lg border border-line bg-app-bg px-3'

export function AgentSettings({ state }: { state: AgentState }): React.JSX.Element {
  const { busy, control } = useAgent()
  const [form, setForm] = useState<AgentPreferences>(state.preferences)
  const set = (change: Partial<AgentPreferences>): void => setForm((old) => ({ ...old, ...change }))
  const changed = JSON.stringify(form) !== JSON.stringify(state.preferences)
  const consent = state.consent

  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">Agent settings</h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void control('PUT', '/agent/preferences', {
            ...form,
            expected_revision: state.revision
          })
        }}
      >
        <label className="text-sm">
          AI for chat
          <select
            className={field}
            value={form.engine}
            onChange={(e) => set({ engine: e.target.value as AgentPreferences['engine'] })}
          >
            {ENGINES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.share_text}
            onChange={(e) => set({ share_text: e.target.checked })}
          />
          Let an online AI read passages, questions and headlines the agent finds
        </label>
        <label className="text-sm">
          Most AI requests in a day
          <input
            type="number"
            required
            min={1}
            max={200}
            className={field}
            value={form.daily_cap || ''}
            onChange={(e) => set({ daily_cap: Number(e.target.value) })}
          />
        </label>
        <p className="text-sm text-muted">
          Used today: {state.calls_today} of {state.preferences.daily_cap}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.proactive}
            onChange={(e) => set({ proactive: e.target.checked })}
          />
          {AGENT_SUGGESTIONS_EN.proactive}
        </label>
        {form.proactive && (
          <div className="flex flex-wrap gap-4">
            <label className="text-sm">
              When it has a suggestion
              <select
                className={field}
                value={form.autonomy}
                onChange={(e) => set({ autonomy: e.target.value as AgentPreferences['autonomy'] })}
              >
                <option value="suggest">Only show it</option>
                <option value="act">Act for me when it can be undone</option>
              </select>
            </label>
            <SuggestionChoices form={form} set={set} />
            <label className="text-sm">
              Plan the day from
              <input
                type="time"
                required
                className={field}
                value={form.plan_time}
                onChange={(e) => set({ plan_time: e.target.value })}
              />
            </label>
            <label className="text-sm">
              Evening check from
              <input
                type="time"
                required
                className={field}
                value={form.evening_time}
                onChange={(e) => set({ evening_time: e.target.value })}
              />
            </label>
            <label className="text-sm">
              Usual study hours
              <input
                type="number"
                required
                min={1}
                max={16}
                className={field}
                value={form.daily_hours || ''}
                onChange={(e) => set({ daily_hours: Number(e.target.value) })}
              />
            </label>
          </div>
        )}
        <Button type="submit" className="self-start" disabled={busy || !changed}>
          Save agent settings
        </Button>
      </form>

      {consent && (
        <section aria-label="What is sent" className="rounded-lg border border-line p-3 text-sm">
          <p>{consent.text}</p>
          <div className="mt-3">
            {consent.accepted ? (
              <Button disabled={busy} onClick={() => void control('DELETE', '/agent/consent')}>
                Stop sending to this AI
              </Button>
            ) : (
              <Button
                disabled={busy || changed}
                onClick={() =>
                  void control('POST', '/agent/consent', {
                    digest: consent.digest,
                    confirmed: true
                  })
                }
              >
                I agree, use this AI
              </Button>
            )}
          </div>
        </section>
      )}

      <SilencedSuggestions state={state} />

      {state.running && state.preferences.proactive && (
        <div className="flex flex-wrap gap-2">
          {state.paused_until ? (
            <Button
              disabled={busy}
              onClick={() => void control('POST', '/agent/pause', { minutes: null })}
            >
              Resume suggestions
            </Button>
          ) : (
            <>
              <Button
                disabled={busy}
                onClick={() => void control('POST', '/agent/pause', { minutes: 60 })}
              >
                Pause suggestions for 1 hour
              </Button>
              <Button
                disabled={busy}
                onClick={() => void control('POST', '/agent/pause', { minutes: 24 * 60 })}
              >
                Pause for 24 hours
              </Button>
            </>
          )}
        </div>
      )}
    </Card>
  )
}

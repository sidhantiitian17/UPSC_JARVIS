import { Button } from '../components/ui/button'
import { AGENT_SUGGESTIONS_EN as T } from '../i18n/screens/agent-suggestions'
import { useAgent, type AgentPreferences, type AgentState } from './agent-context'

const field = 'block min-h-10 rounded-lg border border-line bg-app-bg px-3'
const nameOf = (kind: string): string => T.kinds[kind as keyof typeof T.kinds] ?? kind

/** How many suggestions a day, and in which language. */
export function SuggestionChoices({
  form,
  set
}: {
  form: AgentPreferences
  set: (change: Partial<AgentPreferences>) => void
}): React.JSX.Element {
  return (
    <>
      <label className="text-sm">
        {T.daily}
        <input
          type="number"
          required
          min={1}
          max={10}
          aria-describedby="agent-daily-hint"
          className={field}
          value={form.daily_wakes || ''}
          onChange={(e) => set({ daily_wakes: Number(e.target.value) })}
        />
        <span id="agent-daily-hint" className="mt-1 block text-xs text-muted">
          {T.dailyHint}
        </span>
      </label>
      <label className="text-sm">
        {T.language}
        <select
          className={field}
          value={form.language}
          onChange={(e) => set({ language: e.target.value as AgentPreferences['language'] })}
        >
          <option value="hinglish">{T.hinglish}</option>
          <option value="en">{T.english}</option>
        </select>
      </label>
    </>
  )
}

/** Kinds the owner dismissed three times in a row, each with a way back. */
export function SilencedSuggestions({ state }: { state: AgentState }): React.JSX.Element | null {
  const { busy, control } = useAgent()
  if (!state.silenced?.length) return null
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {state.silenced.map(({ kind, until }) => (
        <li key={kind} className="flex flex-wrap items-center gap-2">
          <span>
            {T.silenced
              .replace('{date}', new Date(until).toLocaleDateString())
              .replace('{kind}', nameOf(kind))}
          </span>
          <Button
            disabled={busy}
            onClick={() => void control('POST', '/agent/wake/bring-back', { kind })}
          >
            {T.bringBack.replace('{kind}', nameOf(kind))}
          </Button>
        </li>
      ))}
    </ul>
  )
}

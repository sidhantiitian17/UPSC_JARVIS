import { useState } from 'react'

import { detectDirective, GUIDES, type Directive } from './directive-guide'

function QuestionGuide({ prompt }: { prompt: string }): React.JSX.Element {
  const { suggestion, candidates } = detectDirective(prompt)
  const [manual, setManual] = useState<Directive | ''>(suggestion ?? '')
  const guide = manual ? GUIDES[manual] : null
  return (
    <details className="mt-3 rounded-lg border border-line p-3 text-sm">
      <summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2">
        Directive coach
      </summary>
      <div className="mt-2 flex flex-col gap-3">
        <p className="text-muted">
          Original offline writing prompts for this question only, not official guidance or a score.
          Check the full question and all its demands yourself.
        </p>
        {suggestion ? (
          <p>Suggested starting point: {suggestion}</p>
        ) : (
          <div>
            <p>There is no clear single leading directive. Choose a guide manually.</p>
            {candidates.length > 0 && (
              <p className="text-muted">Directive-like words found: {candidates.join(', ')}.</p>
            )}
          </div>
        )}
        <label className="flex flex-col gap-1">
          Choose a directive guide
          <select
            value={manual}
            onChange={(event) => setManual(event.target.value as Directive | '')}
            className="min-h-10 w-full rounded-md border border-line bg-app-bg px-2 sm:max-w-xs"
          >
            <option value="">Select guide</option>
            {Object.keys(GUIDES).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {guide && (
          <div className="rounded-md bg-surface-2 p-3">
            <p className="font-semibold">{manual}</p>
            <p className="mt-1">{guide.aim}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              {guide.structure.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-2 text-muted">Check yourself: {guide.check}</p>
          </div>
        )}
      </div>
    </details>
  )
}

export function DirectiveCoach({ prompt }: { prompt: string }): React.JSX.Element {
  return <QuestionGuide key={prompt} prompt={prompt} />
}

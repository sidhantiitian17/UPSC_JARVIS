import { useTopperCopy } from '../i18n/screens/topper-method'
import type { components } from '@jarvis/shared'

type Schemas = components['schemas']
export type Method = Schemas['AnswerMethod']
export type Origin = Schemas['AnswerMethodStep']['origin']

export const PATH = '/mains/methods'
export const field = 'min-h-10 w-full rounded-lg border border-line bg-app-bg px-3'

const clock = (at: number): string => {
  const [h, m, s] = [Math.floor(at / 3600), Math.floor(at / 60) % 60, at % 60]
  const tail = `${m}:${String(s).padStart(2, '0')}`
  return h > 0 ? `${h}:${tail.padStart(5, '0')}` : tail
}

/** The few exact words a step rests on, and who proposed it. */
export function StepOrigin({
  step
}: {
  step: { text: string; quote: string; at: number | null; origin: Origin }
}): React.JSX.Element | null {
  const { text: copy } = useTopperCopy()
  const quoted = step.quote && step.quote.toLowerCase() !== step.text.toLowerCase()
  if (step.origin !== 'ai' && !quoted && step.at === null) return null
  return (
    <p className="text-sm text-muted wrap-anywhere">
      {step.origin === 'ai' && <span className="font-semibold">{copy('aiSuggested')} </span>}
      {step.at !== null && <>{copy('atTime', { time: clock(step.at) })} </>}
      {quoted && <q>{step.quote}</q>}
    </p>
  )
}

export function MethodLabel({ method }: { method: Method }): React.JSX.Element {
  const { text: copy } = useTopperCopy()
  return (
    <p className="text-sm text-muted wrap-anywhere">
      {copy('sourceLabel', { title: method.title })}
      {method.source && ` ${copy('by', { source: method.source })}`}{' '}
      {method.link && (
        <a className="underline" href={method.link} target="_blank" rel="noreferrer">
          {copy('openSource')}
        </a>
      )}
    </p>
  )
}

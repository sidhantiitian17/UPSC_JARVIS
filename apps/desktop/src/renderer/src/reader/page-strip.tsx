import { useRef } from 'react'
import { Button } from '../components/ui/button'
import { useReaderToolsText } from '../i18n/screens/reader-tools'
import { heatLevel, type PageStripData } from './use-page-strip'

const MAX_CELLS = 120
const HEAT = ['', 'bg-accent/25', 'bg-accent/50', 'bg-accent/75', 'bg-accent']

/** The whole book in one row: shade is reading time, a dot is a highlight or note. */
export function PageStrip({
  data,
  page,
  total,
  disabled,
  onOpen
}: {
  data: PageStripData | null
  page: number
  total: number
  disabled: boolean
  onOpen: (page: number) => void
}): React.JSX.Element {
  const text = useReaderToolsText()
  const readingTime = (seconds: number): string => {
    if (seconds < 60) return text('seconds', { n: seconds })
    const minutes = Math.round(seconds / 60)
    return minutes < 60
      ? text('minutes', { n: minutes })
      : text('hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
  }
  const row = useRef<HTMLDivElement>(null)
  const size = Math.max(1, Math.ceil(total / MAX_CELLS))
  const cells = Array.from({ length: Math.ceil(total / size) }, (_, i) => ({
    first: i * size + 1,
    last: Math.min(total, (i + 1) * size),
    seconds: 0,
    longest: 0,
    marks: 0
  }))
  const used = (data?.pages ?? []).filter((p) => p.page <= total)
  for (const p of used) {
    const cell = cells[Math.floor((p.page - 1) / size)]
    cell.seconds += p.seconds
    cell.longest = Math.max(cell.longest, p.seconds)
    cell.marks += p.marks
  }
  const timed = used.filter((p) => p.seconds > 0)
  const sum = timed.reduce((all, p) => all + p.seconds, 0)
  const here = Math.floor((page - 1) / size)

  const move = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const buttons = Array.from(row.current?.querySelectorAll('button') ?? [])
    const next = buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + step]
    if (!step || !next) return
    e.preventDefault()
    next.focus()
  }

  return (
    <div className="shrink-0 text-xs text-muted">
      <div
        ref={row}
        role="group"
        aria-label={text('strip')}
        onKeyDown={move}
        className="flex h-5 overflow-hidden rounded border border-line bg-surface-2"
      >
        {cells.map((cell, index) => {
          const pages = cell.first === cell.last ? `${cell.first}` : `${cell.first}–${cell.last}`
          const label = [
            pages,
            cell.seconds ? readingTime(cell.seconds) : text('noTime'),
            ...(cell.marks ? [text('marked', { n: cell.marks })] : [])
          ].join(', ')
          return (
            <button
              key={cell.first}
              type="button"
              title={label}
              aria-label={text('goTo', { label })}
              aria-current={index === here ? 'page' : undefined}
              tabIndex={index === here ? 0 : -1}
              disabled={disabled}
              data-heat={heatLevel(cell.longest)}
              onClick={() => onOpen(index === here ? page : cell.first)}
              className={`relative min-w-0 flex-1 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-fg ${
                HEAT[heatLevel(cell.longest)]
              } ${index === here ? 'z-10 ring-2 ring-inset ring-fg' : ''}`}
            >
              {cell.marks > 0 && (
                <span className="absolute bottom-0.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-yellow-400 ring-1 ring-black" />
              )}
            </button>
          )
        })}
      </div>
      {timed.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer">
            {timed.length === 1
              ? text('stripSummaryOne', { time: readingTime(sum) })
              : text('stripSummaryMany', { time: readingTime(sum), n: timed.length })}
          </summary>
          <ul className="mt-1 flex max-h-32 flex-wrap gap-1 overflow-auto">
            {timed.map((p) => (
              <li key={p.page}>
                <Button variant="ghost" disabled={disabled} onClick={() => onOpen(p.page)}>
                  {text('stripPageDuration', { page: p.page, time: readingTime(p.seconds) })}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

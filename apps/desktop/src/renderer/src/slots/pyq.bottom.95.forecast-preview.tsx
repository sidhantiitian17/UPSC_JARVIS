import { useId, useState } from 'react'
import { useGate } from '../gate/gate-host'
import { useForecastPreviewText } from '../i18n/screens/forecast-preview'
import { FORECAST_PAPER_IDS, type ForecastScopeId } from '../forecast/preview-types'
import { ForecastPreviewWorkspace } from '../forecast/forecast-preview-workspace'

const scopes = Object.keys(FORECAST_PAPER_IDS) as ForecastScopeId[]

/** Uses the existing lazy slot registry rather than editing PYQ or app routes. */
export default function ForecastSlot(): React.JSX.Element | null {
  const gate = useGate()
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain) return null
  return <CurrentForecastSlot key={gate.privacyRevision} />
}

function CurrentForecastSlot(): React.JSX.Element {
  const text = useForecastPreviewText()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<ForecastScopeId>('prelims:gs1')
  const year = new Date().getFullYear() + 1

  return (
    <section className="space-y-3 rounded-md border border-line p-4">
      <button
        type="button"
        className="font-medium"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {text(open ? 'closePreview' : 'openPreview')}
      </button>
      {open && (
        <div id={id} className="space-y-3">
          <label className="block space-y-1">
            <span>{text('selectPaper')}</span>
            <select
              className="block max-w-full rounded-md border border-line bg-surface p-2"
              value={scope}
              onChange={(event) => {
                const value = event.target.value as ForecastScopeId
                if (Object.hasOwn(FORECAST_PAPER_IDS, value)) setScope(value)
              }}
            >
              {scopes.map((value) => <option key={value} value={value}>{text(value)}</option>)}
            </select>
          </label>
          <p>{text('forecastYear')}: {year}</p>
          <ForecastPreviewWorkspace scope={scope} targetYear={year} />
        </div>
      )}
    </section>
  )
}

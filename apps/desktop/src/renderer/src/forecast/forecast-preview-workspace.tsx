import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { useGate } from '../gate/gate-host'
import { useForecastPreviewText } from '../i18n/screens/forecast-preview'
import { ForecastPreviewPanel } from './forecast-preview-panel'
import {
  FORECAST_PAPER_IDS,
  matchesPreviewRequest,
  type ForecastPreview,
  type ForecastScopeId
} from './preview-types'

type LoadResult = { key: string; preview: ForecastPreview | null }
type ScopeSelection = { scope: ForecastScopeId; targetYear: number }

/** Mount through a screen owned by the merge owner; no provider or write actions. */
export function ForecastPreviewWorkspace(props: ScopeSelection): React.JSX.Element {
  const text = useForecastPreviewText()
  const { privacyRevision, privacyPending, privacyUncertain, annotationsLocked } = useGate()
  // Profile changes use a process restart in study-switch; the privacy provider
  // invalidates in-process erases, including ambiguous outcomes. Unmount the
  // response holder rather than keeping a private stale response in state.
  if (privacyPending || privacyUncertain || annotationsLocked) {
    return <p role="status">{text('privacyHidden')}</p>
  }
  return <CurrentPreview
    key={JSON.stringify([privacyRevision, props.scope, props.targetYear])}
    {...props}
  />
}

function CurrentPreview({ scope, targetYear }: ScopeSelection): React.JSX.Element {
  const text = useForecastPreviewText()
  const paper = FORECAST_PAPER_IDS[scope]
  const key = `${paper}:${targetYear}`
  const [result, setResult] = useState<LoadResult | null>(null)
  useEffect(() => {
    let active = true
    void api<ForecastPreview>(
      'GET', `/forecast/preview?paper=${encodeURIComponent(paper)}&target_year=${targetYear}`
    ).then((preview) => {
      if (active) setResult({ key, preview: matchesPreviewRequest(preview, scope, targetYear) ? preview : null })
    }).catch(() => {
      if (active) setResult({ key, preview: null })
    })
    return () => { active = false }
  }, [key, paper, scope, targetYear])
  // A response from the previous scope cannot render during a scope change.
  if (result?.key !== key) return <p role="status">{text('loadingPreview')}</p>
  if (!result.preview) return <p role="status">{text('unavailablePreview')}</p>
  return <ForecastPreviewPanel preview={result.preview} />
}

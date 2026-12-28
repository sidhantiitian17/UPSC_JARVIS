import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { useForecastPreviewText } from '../i18n/screens/forecast-preview'
import { ForecastPreviewPanel } from './forecast-preview-panel'
import {
  FORECAST_PAPER_IDS,
  type ForecastPreview,
  type ForecastScopeId
} from './preview-types'

type LoadResult = { key: string; preview: ForecastPreview | null }

/** Mount through a screen owned by the merge owner; no provider or write actions. */
export function ForecastPreviewWorkspace({
  scope,
  targetYear
}: {
  scope: ForecastScopeId
  targetYear: number
}): React.JSX.Element {
  const text = useForecastPreviewText()
  const paper = FORECAST_PAPER_IDS[scope]
  const key = `${paper}:${targetYear}`
  const [result, setResult] = useState<LoadResult | null>(null)
  useEffect(() => {
    let active = true
    void api<ForecastPreview>(
      'GET', `/forecast/preview?paper=${encodeURIComponent(paper)}&target_year=${targetYear}`
    ).then((preview) => {
      const sameScope = preview?.scope?.id === scope && preview.targetYear === targetYear
      const knownTrust = ['unavailable', 'synthetic_fixture', 'owner_reviewed_snapshot'].includes(
        preview?.sourceTrust ?? ''
      )
      if (active) setResult({ key, preview: sameScope && knownTrust ? preview : null })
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

import type { components } from '@jarvis/shared'
import { api } from './client'

type Schemas = components['schemas']
export type CurrentAffairsSource = Schemas['CurrentAffairsSourceOut']
export type CurrentAffairsDigest = Schemas['CurrentAffairsDigestOut']

export const listCurrentAffairsSources = (): Promise<Schemas['CurrentAffairsSourcesOut']> =>
  api('GET', '/current-affairs/sources')

export const currentAffairsDigest = (day?: string): Promise<CurrentAffairsDigest> =>
  api('GET', `/current-affairs/digest${day ? `?day=${encodeURIComponent(day)}` : ''}`)

export const importCurrentAffairsSnapshot = (
  sourceId: string,
  xml: string
): Promise<Schemas['CurrentAffairsImportOut']> =>
  api('POST', `/current-affairs/import/${encodeURIComponent(sourceId)}`, { xml })

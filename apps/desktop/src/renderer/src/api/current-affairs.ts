import type { components } from '@jarvis/shared'
import { api } from './client'

type Schemas = components['schemas']
export type CurrentAffairsSource = Schemas['CurrentAffairsSourceOut']
export type CurrentAffairsDigest = Schemas['CurrentAffairsDigestOut']

export const listCurrentAffairsSources = (): Promise<Schemas['CurrentAffairsSourcesOut']> =>
  api('GET', '/current-affairs/sources')

export type CurrentAffairsRegistry = Schemas['CurrentAffairsSourcesOut']

export const switchCurrentAffairsSource = (
  sourceId: string,
  enabled: boolean,
  termsRead: boolean
): Promise<CurrentAffairsRegistry> =>
  api('PUT', `/current-affairs/sources/${encodeURIComponent(sourceId)}/live`, {
    enabled,
    terms_read: termsRead
  })

export const checkCurrentAffairsSources = (): Promise<CurrentAffairsRegistry> =>
  api('POST', '/current-affairs/fetch', { opt_in: true })

export const currentAffairsDigest = (day?: string): Promise<CurrentAffairsDigest> =>
  api('GET', `/current-affairs/digest${day ? `?day=${encodeURIComponent(day)}` : ''}`)

export const importCurrentAffairsSnapshot = (
  sourceId: string,
  xml: string
): Promise<Schemas['CurrentAffairsImportOut']> =>
  api('POST', `/current-affairs/import/${encodeURIComponent(sourceId)}`, { xml })

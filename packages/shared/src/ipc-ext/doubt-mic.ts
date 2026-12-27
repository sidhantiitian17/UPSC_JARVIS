import type { InterviewMicApi } from '../features'

/** What the owner says they will speak. The offline model gets nothing else from the page. */
export const DOUBT_LANGUAGES = ['auto', 'hi', 'en'] as const
export type DoubtLanguage = (typeof DOUBT_LANGUAGES)[number]

type Turn = Parameters<InterviewMicApi['cancel']>[0]
type MicFailure = { kind: 'denied' | 'unavailable' | 'cancelled' | 'stale' }

export type DoubtMicApi = {
  /** Whether offline speech is switched on and its program and model are on this computer. */
  available: () => Promise<boolean>
  start: InterviewMicApi['start']
  stop: (
    turn: Turn,
    pcm: ArrayBuffer,
    language: DoubtLanguage
  ) => Promise<{ kind: 'transcribed'; text: string } | MicFailure>
  cancel: InterviewMicApi['cancel']
}

declare module './index' {
  interface IpcExtensions {
    'doubt-mic': DoubtMicApi
  }
}

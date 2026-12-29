import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { DOUBT_LANGUAGES } from '@jarvis/shared/src/ipc-ext/doubt-mic'
import type { MainExtension } from '../extensions'
import { registerVoiceCapture } from '../voice-capture'

/** The same owner opt-in, Python and offline model as interview practice. */
function available(): boolean {
  const {
    JARVIS_INTERVIEW_MIC: on,
    JARVIS_INTERVIEW_PYTHON: python,
    JARVIS_INTERVIEW_MODEL: model
  } = process.env
  return (
    on === '1' &&
    !!python &&
    !!model &&
    [python, model].every(isAbsolute) &&
    existsSync(python) &&
    existsSync(join(model, 'tokenizer.json'))
  )
}

const register: MainExtension = (context) => {
  context.handle('available', available)
  registerVoiceCapture(context, {
    route: '#/study',
    enabled: available,
    args: ([language]) => {
      const listed = DOUBT_LANGUAGES.find((known) => known === language)
      return listed ? ['text', listed] : null
    },
    read: (output) => {
      const text = (output as { text?: unknown } | null)?.text
      if (typeof text !== 'string' || !text || text.length > 1200) throw new Error('not text')
      return { kind: 'transcribed' as const, text }
    }
  })
}
export default register

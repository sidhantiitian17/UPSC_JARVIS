import type { SpokenAnswer } from '@jarvis/shared'
import type { MainExtension } from '../extensions'
import { registerVoiceCapture } from '../voice-capture'

const register: MainExtension = (context) =>
  registerVoiceCapture(context, {
    route: '#/interview',
    enabled: () => process.env.JARVIS_INTERVIEW_MIC === '1',
    args: () => [],
    read: (output) => ({ ...(output as SpokenAnswer), kind: 'transcribed' })
  })
export default register

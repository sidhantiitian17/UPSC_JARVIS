import { useLocale } from '../i18n/locale-context'
import { INTERVIEW_CORE_MESSAGES, type InterviewCoreKey } from '../i18n/screens/interview-core'
import { screenText } from '../i18n/screens/types'
import type { SpokenAnswer } from '@jarvis/shared'
import { useLayoutEffect, useState } from 'react'
import { useGate } from '../gate/gate-host'
import { InterviewCamera, type Frame } from './interview-camera'
import { InterviewMic } from './interview-mic'
import { AnswerReview } from './profile/answer-review'

type PracticeProps = { question: number; prompt: string; draft: string; revision: number }

export function AnswerPractice(props: PracticeProps): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <Turn key={props.question + ':' + privacyRevision} {...props} />
}

function Turn({ question, prompt, draft, revision }: PracticeProps): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: InterviewCoreKey, vars?: Record<string, string | number>): string =>
    screenText(INTERVIEW_CORE_MESSAGES, locale, key, vars)
  const [speech, setSpeech] = useState<SpokenAnswer>()
  const [frames, setFrames] = useState<Frame[]>([])
  useLayoutEffect(() => {
    const clear = (): void => {
      setSpeech(undefined)
      setFrames([])
    }
    window.addEventListener('blur', clear)
    return () => window.removeEventListener('blur', clear)
  }, [])
  return (
    <>
      <InterviewMic question={question} onSpeech={setSpeech} />
      <InterviewCamera question={question} onFrames={setFrames} />
      <details lang={locale} className="mt-4 rounded-lg border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium">{msg('coachingReport')}</summary>
        <h3 className="mt-3 font-semibold">{msg('delivery')}</h3>
        <Coaching speech={speech} frames={frames} />
        {!!frames.length && (
          <button type="button" className="mt-2 underline" onClick={() => setFrames([])}>
            {msg('clearCamera')}
          </button>
        )}
        <h3 className="my-3 font-semibold">{msg('contentPractice')}</h3>
        {draft.trim() || speech?.text.trim() ? (
          <AnswerReview
            key={revision + ':' + Boolean(speech)}
            question={prompt}
            practice={{ draft, transcript: speech?.text }}
          />
        ) : (
          <p>{msg('emptyContent')}</p>
        )}
      </details>
    </>
  )
}

export function Coaching({
  speech,
  frames
}: {
  speech?: SpokenAnswer
  frames: Frame[]
}): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: InterviewCoreKey, vars?: Record<string, string | number>): string =>
    screenText(INTERVIEW_CORE_MESSAGES, locale, key, vars)
  const camera = frames.at(-1)
  const checks: number[] = []
  const tips: string[] = []
  if (speech) {
    const pace = speech.wpm >= 100 && speech.wpm <= 160
    checks.push(pace ? 100 : 0, speech.fillers.length ? 0 : 100)
    if (!pace) tips.push(speech.wpm < 100 ? msg('shortOpening') : msg('slowDown'))
    if (speech.fillers.length) tips.push(msg('filler'))
  }
  if (camera) {
    checks.push(camera.contact, camera.upright)
    if (camera.contact < 75) tips.push(msg('lens'))
    if (camera.upright < 75) tips.push(msg('shoulders'))
  }
  const score = checks.length ? Math.round(checks.reduce((a, b) => a + b, 0) / checks.length) : null
  return (
    <div lang={locale} className="mt-3 space-y-2">
      <p className="font-medium">
        {msg('practiceScore', { score: score === null ? msg('unavailable') : score + '/100' })}
      </p>
      {score !== null && (
        <p className="text-muted">
          {msg('deliveryScore', {
            number: checks.length,
            low: Math.min(...checks),
            high: Math.max(...checks)
          })}
        </p>
      )}
      <p>
        {speech ? (
          <>
            {msg('wholeRecording', {
              wpm: speech.wpm,
              fillers: speech.fillers.length,
              pauses: speech.pauses,
              pitch:
                speech.pitchVariationHz === null
                  ? msg('unavailable')
                  : speech.pitchVariationHz + ' Hz'
            })}
          </>
        ) : (
          msg('audioUnavailable')
        )}
      </p>
      {camera ? (
        <>
          <p>{msg('cameraChecks', { lens: camera.contact, upright: camera.upright })}</p>
          <details>
            <summary className="cursor-pointer">
              {msg('timeline', { count: frames.length })}
            </summary>
            <p>{msg('cameraTime')}</p>
            <ol className="max-h-48 overflow-auto tabular-nums" tabIndex={0}>
              {frames.map((frame) => (
                <li key={frame.seconds} className="border-b border-line py-1">
                  {msg('frame', {
                    seconds: frame.seconds.toFixed(2),
                    lens: frame.contact,
                    upright: frame.upright,
                    hands: frame.fidget === null ? msg('unavailable') : frame.fidget + '%',
                    yaw: frame.yaw,
                    pitch: frame.pitch,
                    roll: frame.roll
                  })}
                </li>
              ))}
            </ol>
          </details>
        </>
      ) : (
        <p>{msg('cameraUnavailable')}</p>
      )}
      <p>
        {msg('nextAttempt')} {tips.join(' ') || msg('rehearse')}
      </p>
    </div>
  )
}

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
      <details className="mt-4 rounded-lg border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium">Coaching report</summary>
        <h3 className="mt-3 font-semibold">Delivery</h3>
        <Coaching speech={speech} frames={frames} />
        {!!frames.length && (
          <button type="button" className="mt-2 underline" onClick={() => setFrames([])}>
            Clear camera results
          </button>
        )}
        <h3 className="my-3 font-semibold">Content · separate practice score</h3>
        {draft.trim() || speech?.text.trim() ? (
          <AnswerReview
            key={revision + ':' + Boolean(speech)}
            question={prompt}
            practice={{ draft, transcript: speech?.text }}
          />
        ) : (
          <p>Type a draft or analyse a recording to review content.</p>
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
  const camera = frames.at(-1)
  const checks: number[] = []
  const tips: string[] = []
  if (speech) {
    const pace = speech.wpm >= 100 && speech.wpm <= 160
    checks.push(pace ? 100 : 0, speech.fillers.length ? 0 : 100)
    if (!pace)
      tips.push(
        speech.wpm < 100
          ? 'Try a shorter opening with fewer gaps.'
          : 'Slow down between key points.'
      )
    if (speech.fillers.length) tips.push('Replace a possible filler with a silent breath.')
  }
  if (camera) {
    checks.push(camera.contact, camera.upright)
    if (camera.contact < 75) tips.push('Look back at the lens when finishing a point.')
    if (camera.upright < 75) tips.push('Reset your shoulders between points.')
  }
  const score = checks.length ? Math.round(checks.reduce((a, b) => a + b, 0) / checks.length) : null
  return (
    <div className="mt-3 space-y-2">
      <p className="font-medium">
        Practice score: {score === null ? 'unavailable' : score + '/100'}
      </p>
      {score !== null && (
        <p className="text-muted">
          Delivery only · equal average of {checks.length} checks (check range {Math.min(...checks)}
          –{Math.max(...checks)}). Practice targets, not content evaluation.
        </p>
      )}
      <p>
        {speech ? (
          <>
            Whole recording: {speech.wpm} words/min (target 100–160), {speech.fillers.length}{' '}
            possible fillers (target 0). Each target met earns 100, otherwise 0. Context only:{' '}
            {speech.pauses} pauses, pitch spread{' '}
            {speech.pitchVariationHz === null ? 'unavailable' : speech.pitchVariationHz + ' Hz'}.
          </>
        ) : (
          'Audio unavailable · opt into local analysis and stop recording to include speech.'
        )}
      </p>
      {camera ? (
        <>
          <p>
            Camera checks: {camera.contact}% lens alignment, {camera.upright}% upright across
            visible samples.
          </p>
          <details>
            <summary className="cursor-pointer">
              Camera timeline · last {frames.length} samples
            </summary>
            <p>
              Time from camera start · running percentages · head angles (yaw/pitch/roll). Hand
              movement includes gestures.
            </p>
            <ol className="max-h-48 overflow-auto tabular-nums" tabIndex={0}>
              {frames.map((frame) => (
                <li key={frame.seconds} className="border-b border-line py-1">
                  {frame.seconds.toFixed(2)} s · lens {frame.contact}% · upright {frame.upright}% ·
                  hands {frame.fidget === null ? 'unavailable' : frame.fidget + '%'} · {frame.yaw}°/
                  {frame.pitch}°/{frame.roll}°
                </li>
              ))}
            </ol>
          </details>
        </>
      ) : (
        <p>Camera unavailable · stop a calibrated camera to include samples.</p>
      )}
      <p>
        Next attempt:{' '}
        {tips.join(' ') ||
          'Rehearse aloud, then check that your first sentence answers the question directly.'}
      </p>
    </div>
  )
}

import { useLocale } from '../i18n/locale-context'
import { INTERVIEW_MEDIA_MESSAGES } from '../i18n/screens/interview-media'
import { screenText } from '../i18n/screens/types'
import { useLayoutEffect, useRef, useState } from 'react'
import { useGate } from '../gate/gate-host'
import { createMeter, type Estimate } from './vision'

export type Frame = Estimate & { seconds: number }
type CameraProps = { onFrames: (frames: Frame[]) => void }
export function InterviewCamera({
  question,
  onFrames
}: CameraProps & { question: number }): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <Camera key={question + ':' + privacyRevision} onFrames={onFrames} />
}

function Camera({ onFrames }: CameraProps): React.JSX.Element {
  const { locale } = useLocale()
  const t = (
    key: keyof typeof INTERVIEW_MEDIA_MESSAGES.en,
    vars?: Record<string, string | number>
  ): string => screenText(INTERVIEW_MEDIA_MESSAGES, locale, key, vars)
  const frames = useRef<Frame[]>([])
  const [consent, setConsent] = useState(false)
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState<
    '' | 'cameraPreparing' | 'cameraUnavailable' | 'cameraView' | 'cameraCalibrating'
  >('')
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const cleanup = useRef<() => void>(undefined)
  function stop(): void {
    frames.current = []
    cleanup.current?.()
    cleanup.current = undefined
    setConsent(false)
    setRunning(false)
    setEstimate(null)
    setStatus('')
  }
  useLayoutEffect(() => {
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('blur', stop)
      cleanup.current?.()
    }
  }, [])

  async function start(): Promise<void> {
    const api = window.jarvis?.ext?.['interview-camera']
    const preview = video.current
    if (!consent || !preview || cleanup.current) return
    onFrames([])
    setConsent(false)
    setRunning(true)
    setStatus('cameraPreparing')
    const id = crypto.randomUUID()
    let stream: MediaStream | undefined
    let detector: Awaited<ReturnType<typeof import('./vision-detector').createDetector>> | undefined
    let active = true
    function fail(): void {
      if (!active) return
      stop()
      setStatus('cameraUnavailable')
    }
    let timer = setTimeout(fail, 20000)
    cleanup.current = () => {
      active = false
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
      preview.srcObject = null
      void api?.cancel(id).catch(() => {})
      detector?.close()
    }
    try {
      const models = await api?.models()
      if (!active) return
      if (!api || !models || !(await api.start(id, true))) return fail()
      if (!active) return
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 } },
        audio: false
      })
      if (!active) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      await api.cancel(id)
      if (!active) return
      stream.getVideoTracks()[0].onended = fail
      preview.srcObject = stream
      await preview.play()
      if (!active) return
      const { createDetector } = await import('./vision-detector')
      if (!active) return
      detector = await createDetector(models)
      if (!active) {
        detector.close()
        return
      }
      clearTimeout(timer)
      const measure = createMeter()
      let last = -1
      function tick(): void {
        if (!active || !detector || !preview) return
        try {
          if (preview.readyState >= 2 && preview.currentTime !== last) {
            last = preview.currentTime
            const sample = detector.sample(preview)
            const value = sample ? measure(sample) : null
            setEstimate(value)
            if (value) {
              frames.current.push({ ...value, seconds: last })
              if (frames.current.length > 240) frames.current.shift()
            }
            setStatus(!sample ? 'cameraView' : value ? '' : 'cameraCalibrating')
          }
          timer = setTimeout(tick, 250)
        } catch {
          fail()
        }
      }
      tick()
    } catch {
      fail()
    }
  }

  return (
    <section
      className="mt-4 min-w-0 space-y-2 [overflow-wrap:anywhere] rounded-lg border border-line p-3 text-sm"
      aria-label={t('cameraRegion')}
    >
      <p>{t('cameraIntro')}</p>
      <div className="flex flex-wrap items-center gap-3">
        {!running && (
          <label>
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />{' '}
            {t('cameraConsent')}
          </label>
        )}
        <button
          type="button"
          className="rounded-lg border border-line px-3 py-2 hover:bg-surface-2 disabled:opacity-50"
          disabled={!running && !consent}
          onClick={
            running
              ? () => {
                  onFrames(frames.current)
                  stop()
                }
              : () => void start()
          }
        >
          {running ? t('cameraStop') : t('cameraCalibrate')}
        </button>
      </div>
      <video hidden={!running} ref={video} muted playsInline className="max-h-40 rounded-lg" />
      {status && <p role="status">{t(status)}</p>}
      {estimate && (
        <div aria-label={t('cameraEstimates')} role="group">
          <p>
            {t('cameraMetrics', {
              contact: estimate.contact,
              upright: estimate.upright,
              fidget: estimate.fidget === null ? t('cameraWrists') : estimate.fidget + '%'
            })}
          </p>
          <p>
            {t('cameraHead', { yaw: estimate.yaw, pitch: estimate.pitch, roll: estimate.roll })}
          </p>
          <p className="text-muted">{t('cameraDetails')}</p>
        </div>
      )}
    </section>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../../api/client'
import { problem } from '../../mains/problem'
import { createSender, type Sender } from './sender'
import { createPlayer, openMic, type Mic, type Player } from './sound'
import type { End } from './text'

type Schemas = components['schemas']
type Events = Schemas['LiveInterviewEvents']
type Start = Schemas['LiveInterviewStart']
export type Turn = Schemas['LiveInterviewTurn']
export type Phase = 'idle' | 'starting' | 'connecting' | 'asking' | 'listening' | 'review'

const base = (id: string): string => `/interview/live/${id}`
const NO_MIC =
  'The microphone is blocked, in use or missing, so nothing was sent. Check it in Windows, then try again.'

/** One run of the interview, so that anything late from an earlier one can see that it is over. */
type Run = {
  over: boolean
  answering?: boolean
  id?: string
  mic?: Mic
  player?: Player
  sender?: Sender
  forget?: () => void
}

export type LiveInterview = {
  phase: Phase
  question: string
  answer: string
  secondsLeft: number | null
  ended: End | null
  turns: Turn[]
  error: string
  start: (options: Start) => Promise<void>
  stop: () => Promise<void>
  show: (id: string) => Promise<void>
  save: (turns: Turn[], score: boolean) => Promise<number[] | null>
  discard: () => Promise<void>
}

export function useLiveInterview(): LiveInterview {
  const [phase, setPhase] = useState<Phase>('idle')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [ended, setEnded] = useState<End | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [error, setError] = useState('')
  const current = useRef<Run>(undefined)
  const saved = useRef<string>(undefined)

  /** Microphone and speaker go first; they must not wait for the service. */
  const silence = useCallback((run: Run): void => {
    run.over = true
    run.mic?.stop()
    run.sender?.close()
    run.player?.close()
    run.mic = run.sender = run.player = undefined
    run.forget?.()
    void window.jarvis?.ext?.['interview-live']?.release().catch(() => undefined)
  }, [])

  const review = useCallback((transcript: Schemas['LiveInterviewTranscript']): void => {
    saved.current = transcript.id
    setTurns(transcript.turns)
    setEnded(transcript.ended)
    setPhase('review')
  }, [])

  const stop = useCallback(async (): Promise<void> => {
    const run = current.current
    if (!run || run.over) return
    silence(run)
    if (!run.id) return setPhase('idle')
    try {
      review(await api('POST', `${base(run.id)}/stop`))
    } catch (e) {
      setError(problem(e))
      setPhase('idle')
    }
  }, [review, silence])

  useEffect(
    () => () => {
      const run = current.current
      if (!run || run.over) return
      silence(run)
      if (run.id)
        void window.jarvis
          .api({ method: 'POST', path: `${base(run.id)}/stop` })
          .catch(() => undefined)
    },
    [silence]
  )

  const follow = useCallback(
    async (run: Run, id: string): Promise<void> => {
      let after = 0
      while (!run.over) {
        const news = await api<Events>('GET', `${base(id)}/events?after=${after}`)
        if (run.over) return
        for (const event of news.events) {
          after = event.seq
          if (event.kind === 'audio') run.player?.play(event.audio)
          else if (event.kind === 'drop') run.player?.drop()
          else if (event.kind === 'said') {
            // The first words after an answer open a new question.
            if (run.answering) {
              run.answering = false
              setAnswer('')
              setQuestion(event.text)
            } else setQuestion((text) => text + event.text)
          } else if (event.kind === 'heard') {
            run.answering = true
            setAnswer((text) => text + event.text)
          }
        }
        setSecondsLeft(news.seconds_left)
        if (news.ended) {
          silence(run)
          review(await api('GET', `${base(id)}/transcript`))
          return
        }
        setPhase(news.phase as Phase)
      }
    },
    [review, silence]
  )

  const start = useCallback(
    async (options: Start): Promise<void> => {
      const mics = window.jarvis?.ext?.['interview-live']
      if (current.current && !current.current.over) return
      const run: Run = { over: false }
      current.current = run
      setError('')
      setEnded(null)
      setQuestion('')
      setAnswer('')
      setSecondsLeft(null)
      setPhase('starting')
      const fail = (text: string): void => {
        if (run.over) return
        silence(run)
        setError(text)
        setPhase('idle')
      }
      try {
        run.forget = mics?.onAway(() => void stop())
        if (!(await mics?.allowMic())) return fail(NO_MIC)
        // The microphone first: when it is refused, no connection is ever made.
        const mic = await openMic((chunk) => run.sender?.push(chunk))
        if (run.over) return mic.stop()
        run.mic = mic
      } catch {
        return fail(NO_MIC)
      }
      try {
        run.player = createPlayer()
        const { id } = await api<Schemas['LiveInterviewStarted']>(
          'POST',
          '/interview/live/start',
          options
        )
        run.id = id
        if (run.over) {
          // Left while it was opening: the unmount could not know the id yet.
          await api('DELETE', base(id))
          return
        }
        run.sender = createSender(id)
        setPhase('connecting')
        await follow(run, id)
      } catch (e) {
        if (run.id && !run.over)
          void window.jarvis
            .api({ method: 'POST', path: `${base(run.id)}/stop` })
            .catch(() => undefined)
        fail(problem(e))
      }
    },
    [follow, silence, stop]
  )

  const show = useCallback(
    async (id: string): Promise<void> => {
      try {
        review(await api('GET', `${base(id)}/transcript`))
      } catch (e) {
        setError(problem(e))
      }
    },
    [review]
  )
  const close = (): void => {
    saved.current = undefined
    setTurns([])
    setEnded(null)
    setPhase('idle')
  }
  const save = async (corrected: Turn[], score: boolean): Promise<number[] | null> => {
    if (!saved.current) return null
    setError('')
    try {
      const body = { turns: corrected, score }
      const done = await api<Schemas['LiveInterviewSaved']>(
        'POST',
        `${base(saved.current)}/save`,
        body
      )
      close()
      return done.answer_ids
    } catch (e) {
      setError(problem(e))
      return null
    }
  }
  const discard = async (): Promise<void> => {
    try {
      if (saved.current) await api('DELETE', base(saved.current))
      close()
    } catch (e) {
      setError(problem(e))
    }
  }
  return {
    phase,
    question,
    answer,
    secondsLeft,
    ended,
    turns,
    error,
    start,
    stop,
    show,
    save,
    discard
  }
}

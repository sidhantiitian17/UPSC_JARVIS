import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { Button } from '../../components/ui/button'
import { MEMBERS } from './members'
import { phoneTurn } from './speech'
import type { Stage } from './stage'

export type Signal = components['schemas']['RoomNow']
const POLL_MS = 1000
const plate = (id: string): string => MEMBERS.find((m) => m.id === id)?.plate ?? ''

/** The photo-like people in 3D, or the drawn ones where the PC has no 3D. Each comes in its own file. */
type Look = 'lifelike' | 'drawn'
async function stageFor(
  look: Look,
  canvas: HTMLCanvasElement,
  calm: boolean,
  onLost: () => void
): Promise<Stage> {
  if (look === 'drawn') return (await import('./stage')).createStage(canvas, MEMBERS, calm)
  const { createLifelikeStage } = await import('./lifelike-stage')
  return createLifelikeStage(canvas, MEMBERS, calm, onLost)
}

type Shown = { asking: string | null; question: string; over: boolean; problem: string | null }
const START: Shown = { asking: null, question: '', over: false, problem: null }

/** The panel over the whole window. `ask` tells who is asking; it is called only while this is open. */
export function InterviewRoom({
  ask,
  onLeave,
  note = ''
}: {
  ask: () => Promise<Signal>
  onLeave: () => void
  note?: string
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const room = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<Shown>(START)
  const [captions, setCaptions] = useState(true)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [look, setLook] = useState<Look>('lifelike')

  useEffect(() => {
    let open = true
    let stage: Stage | undefined
    let poll: ReturnType<typeof setTimeout> | undefined
    let end: ReturnType<typeof setTimeout> | undefined
    let last = 0
    let asking = false
    const listen = (changed: Partial<Shown> = {}): void => {
      clearTimeout(end)
      if (asking) stage?.listen()
      asking = false
      setShown((now) => ({ ...now, asking: null, ...changed }))
    }
    const lost = (problem: string): void => {
      last = 0 // when the line is back, the same question goes on if there is time left
      listen({ problem })
    }
    const take = (signal: Signal): void => {
      if (signal.over) return listen({ over: true, problem: null })
      if (signal.problem) return lost(signal.problem)
      if (!signal.member) return listen({ problem: null })
      if (signal.seq === last) return setShown((now) => ({ ...now, problem: null }))
      last = signal.seq
      const ago = signal.age_ms / 1000
      const { words, seconds } = phoneTurn(signal.question)
      const left = seconds - ago
      // Too late to look right: the question can still be read, but nobody's lips move.
      if (left <= 0) return listen({ question: signal.question, problem: null })
      clearTimeout(end)
      asking = true
      stage?.say(signal.member, words, { ago })
      setShown({ asking: signal.member, question: signal.question, over: false, problem: null })
      end = setTimeout(() => listen(), left * 1000)
    }
    const next = async (): Promise<void> => {
      let over = false
      try {
        const signal = await ask()
        if (!open) return
        over = signal.over
        take(signal)
      } catch {
        if (!open) return
        lost('The local service did not answer.')
      }
      if (!over) poll = setTimeout(() => void next(), POLL_MS)
    }
    const resize = (): void => stage?.resize()
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const draw = (): void => {
      if (!open) return
      setReady(false)
      setLook('drawn')
    }
    stageFor(look, canvas.current!, calm, draw).then(
      (made) => {
        if (!open) return made.destroy()
        stage = made
        setReady(true)
        void next()
      },
      () => {
        if (!open) return
        if (look === 'lifelike') return draw()
        // The words are worth having even where the picture cannot be drawn.
        setFailed(true)
        void next()
      }
    )
    window.addEventListener('resize', resize)
    return () => {
      open = false
      clearTimeout(poll)
      clearTimeout(end)
      window.removeEventListener('resize', resize)
      stage?.destroy()
    }
  }, [ask, look])

  // Nothing behind the room may take the keyboard while it is open.
  useEffect(() => {
    const app = document.getElementById('root')
    const before = document.activeElement
    app?.setAttribute('inert', '')
    room.current?.focus()
    return () => {
      app?.removeAttribute('inert')
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  const state = shown.over
    ? 'The interview is over'
    : shown.asking
      ? `${plate(shown.asking)} is asking`
      : 'The panel is listening'
  return (
    <div
      ref={room}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Interview room"
      className="interview-room fixed inset-0 z-50 overflow-hidden bg-[#24120a] text-[#fff6e4]"
    >
      <canvas
        key={look} // a canvas that has held 3D can hold nothing else
        ref={canvas}
        role="img"
        aria-label="Five panel members sitting behind a long wooden table"
        className="absolute inset-0 size-full"
      />
      {!ready && (
        <p className="absolute inset-0 grid place-items-center p-6 text-center">
          {failed ? 'The room cannot be drawn on this PC.' : 'Preparing the room…'}
        </p>
      )}
      <div className="absolute inset-x-4 top-10 flex items-start justify-between gap-3">
        <div className="flex flex-col items-start gap-2">
          <p role="status" className="rounded-full bg-black/70 px-4 py-2 font-semibold">
            {state}
          </p>
          {(shown.problem || note) && (
            <p className="max-w-sm rounded-lg bg-black/70 px-4 py-2 text-sm">
              {shown.problem || note}
            </p>
          )}
        </div>
        <Button onClick={onLeave}>Leave (Esc)</Button>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 bg-linear-to-t from-black/85 to-transparent px-6 pt-14 pb-5">
        {captions && shown.question && (
          <p className="max-w-3xl rounded-2xl bg-black/70 px-5 py-3 text-center font-serif text-2xl leading-snug text-balance wrap-anywhere">
            {shown.question}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-4 text-sm">
          <Button onClick={() => setCaptions(!captions)}>
            {captions ? 'Hide captions' : 'Show captions'}
          </Button>
          <span>
            {look === 'lifelike' && 'These people are invented and made by AI. '}
            This room does not use your microphone.
          </span>
        </div>
      </div>
    </div>
  )
}

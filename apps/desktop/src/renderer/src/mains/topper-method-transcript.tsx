import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { LectureApi } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { handOver } from './transcript-handoff'

/** The page snapshot stops at this length. */
const SNAPSHOT = 9000
/** Less than this is a caption on the video, not an open transcript. */
const SHORTEST = 200

/** Shown under the Focus Browser, because the page closes when the owner leaves that screen. */
export function MethodFromTranscript(): React.JSX.Element | null {
  const browser = window.jarvis?.ext?.lecture
  return browser ? <Reader browser={browser} /> : null
}

function Reader({ browser }: { browser: LectureApi }): React.JSX.Element {
  const navigate = useNavigate()
  const [message, setMessage] = useState('')

  const read = async (): Promise<void> => {
    const page = await browser.lecture().catch(() => null)
    if (!page) return setMessage('No video is open under “Study web”.')
    if (!page.unlocked) return setMessage('Unlock the video first with “Check relevance”.')
    const text = page.transcript.trim()
    if (text.length < SHORTEST)
      return setMessage('Choose “Show transcript” on the video page, then press again.')
    handOver({
      text,
      title: page.title.replace(/ - YouTube$/, '').slice(0, 200),
      source: page.channel.slice(0, 200),
      link: `https://www.youtube.com/watch?v=${page.id}`
    })
    navigate('/mains')
  }
  return (
    <Card className="mt-4 flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Is this a talk about writing answers?</h2>
      <p className="text-sm text-muted">
        Open its transcript on the page, then turn it into your own checklist in Mains Studio. This
        reads only the transcript text now visible, at most {SNAPSHOT.toLocaleString()} characters.
        Nothing is downloaded, and the text is not saved.
      </p>
      <div>
        <Button onClick={() => void read()}>Make an answer method</Button>
      </div>
      <p role="status" className="text-sm">
        {message}
      </p>
    </Card>
  )
}

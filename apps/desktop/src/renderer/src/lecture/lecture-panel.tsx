import { WebAssist } from './web-assist'
import { StudyTools } from './study-tools'
import { useState, useEffect } from 'react'
import type { LectureApi, LecturePage } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'

const SOURCES_UNAVAILABLE = 'Sources unavailable'
const SOURCES_RETRY_MS = 1000

export function LecturePanel(): React.JSX.Element {
  const browser = window.jarvis?.ext?.lecture
  return browser ? <Panel browser={browser} /> : <aside />
}
function Panel({ browser }: { browser: LectureApi }): React.JSX.Element {
  const [page, setPage] = useState<LecturePage | null>(null)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh(): Promise<void> {
      const next = await browser.lecture().catch(() => null)
      if (stopped) return
      setPage(next)
      timer = setTimeout(refresh, 750)
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [browser])
  return (
    <aside className="grid max-h-[calc(100vh-220px)] content-start gap-3 overflow-auto rounded-lg border border-line bg-surface p-4 text-sm">
      {page ? (
        <Gate key={page.id} page={page} browser={browser} />
      ) : (
        <WebAssist browser={browser} />
      )}
    </aside>
  )
}

function Gate({ page, browser }: { page: LecturePage; browser: LectureApi }): React.JSX.Element {
  const [sources, setSources] = useState<string[] | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // The sidecar can answer 503 while it is still starting; keep asking until the list arrives.
    let alive = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      api<string[]>('GET', '/lectures/sources').then(
        (list) => {
          if (!alive) return
          setSources(list)
          setStatus((current) => (current === SOURCES_UNAVAILABLE ? '' : current))
        },
        () => {
          if (!alive) return
          setStatus(SOURCES_UNAVAILABLE)
          retry = setTimeout(load, SOURCES_RETRY_MS)
        }
      )
    }
    load()
    return () => {
      alive = false
      clearTimeout(retry)
    }
  }, [])
  async function update(next?: string[], approve = false): Promise<void> {
    setBusy(true)
    try {
      if (next) {
        setSources(await api<string[]>('PUT', '/lectures/sources', next))
        setStatus('Sources saved')
      } else setStatus(await (approve ? browser.approve() : browser.check()))
    } catch {
      setStatus('Could not update. Try again.')
    } finally {
      setBusy(false)
    }
  }
  // Handles are not case-sensitive on YouTube, so an allowed "@drishtiiasvideos" is the
  // "@DrishtiIASvideos" the page shows.
  const allowed = (source: string): boolean =>
    !!sources?.some((s) => s.toLowerCase() === source.toLowerCase())
  const sourceAllowed = allowed(page.channel) || allowed(page.playlist)
  return (
    <>
      <h2 className="text-lg font-semibold">Lecture desk</h2>
      <p>{page.title}</p>
      <strong className="text-accent">{page.channel}</strong>
      {page.unlocked && <StudyTools page={page} browser={browser} />}
      {!page.unlocked && (
        <>
          <p className="text-muted">
            Playback is locked. Allow the channel or playlist, then either send the title and
            description to Study AI for a UPSC check, or approve this one video yourself — that
            needs no AI and also covers a motivation video.
          </p>
          {sources && (
            <>
              {page.channel && !allowed(page.channel) && (
                <Button disabled={busy} onClick={() => void update([...sources, page.channel])}>
                  Allow channel
                </Button>
              )}
              {page.playlist && !allowed(page.playlist) && (
                <Button disabled={busy} onClick={() => void update([...sources, page.playlist])}>
                  Allow playlist
                </Button>
              )}
              <details>
                <summary>Allowed sources ({sources.length})</summary>
                {sources.map((s) => (
                  <Button
                    key={s}
                    disabled={busy}
                    onClick={() => void update(sources.filter((x) => x !== s))}
                  >
                    Remove {s}
                  </Button>
                ))}
              </details>
            </>
          )}
          <Button variant="primary" disabled={busy || !sources} onClick={() => void update()}>
            Check relevance
          </Button>
          <Button
            disabled={busy || !sources || (!sourceAllowed && !!(page.channel || page.playlist))}
            onClick={() => void update(undefined, true)}
          >
            I approve this video — play it
          </Button>
          {sources && !sourceAllowed && (page.channel || page.playlist) && (
            <p className="text-muted">Allow the channel or playlist first, then approve.</p>
          )}
          <p role="status">{busy ? 'Working…' : status}</p>
        </>
      )}
    </>
  )
}

import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { watchUrl } from './feed'

const NAME = 'youtube_lecture_search_key'
const field = 'block w-full rounded-md border border-line bg-surface p-2'

type Topic = { id: string; title: string }
type Setup = { key_set: boolean; remaining_today: number }
type Preview = { preview_id: string; query: string; topic_id: string }
type ToolReply = { result?: { structuredContent?: { receipt: string }; isError?: boolean } }
type Hit = { video_id: string; title: string; channel: string }
type Results = { source: 'YouTube'; results: Hit[] }

function revoke(previewId: string | null): void {
  if (previewId)
    void api('POST', '/lecture-search/cancel', { preview_id: previewId }).catch(() => {})
}

export function LectureDiscovery({
  topics,
  onChoose
}: {
  topics: Topic[]
  onChoose: (link: string, topicId: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [key, setKey] = useState('')
  const [topicId, setTopicId] = useState('')
  const [language, setLanguage] = useState<'en' | 'hi'>('en')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [approved, setApproved] = useState(false)
  const [hits, setHits] = useState<{ topic: string; items: Hit[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const generation = useRef(0)
  const pending = useRef<string | null>(null)
  const inFlight = useRef(false)

  useEffect(
    () => () => {
      generation.current++
      revoke(pending.current)
      pending.current = null
    },
    []
  )

  function clear(): void {
    generation.current++
    revoke(pending.current)
    pending.current = null
    inFlight.current = false
    setApproved(false)
    setPreview(null)
    setHits(null)
    setBusy(false)
    setNotice('')
  }

  async function run(action: (current: () => boolean) => Promise<void>): Promise<void> {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setNotice('')
    const version = generation.current
    const current = (): boolean => generation.current === version
    try {
      await action(current)
    } catch {
      if (current()) setNotice('Search unavailable. Check your key, network or daily quota.')
    } finally {
      if (current()) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }

  async function refresh(current: () => boolean): Promise<void> {
    const result = await api<Setup>('GET', '/lecture-search/setup')
    if (current()) setSetup(result)
  }

  function toggle(): void {
    clear()
    setKey('')
    setOpen(!open)
    if (!open) void run(refresh)
  }

  function previewSearch(): void {
    clear()
    if (!topicId || !topics.some((topic) => topic.id === topicId)) return
    void run(async (current) => {
      const plan = await api<Preview>('POST', '/lecture-search/preview', {
        topic_id: topicId,
        language
      })
      if (!current()) {
        revoke(plan.preview_id)
        return
      }
      pending.current = plan.preview_id
      setPreview(plan)
    })
  }

  function search(): void {
    if (!approved || !preview) return
    setApproved(false)
    setPreview(null)
    void run(async (current) => {
      try {
        const grant = await api<{ approval_id: string }>('POST', '/lecture-search/approve', {
          preview_id: preview.preview_id,
          approved: true
        })
        if (!current()) return
        const dispatch = await api<ToolReply>('POST', '/lecture-search/mcp', {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': { name: 'jarvis-desktop', version: '1.0.0' },
              'io.modelcontextprotocol/clientCapabilities': {}
            },
            name: 'find_youtube_lecture',
            arguments: { approval_id: grant.approval_id }
          }
        })
        if (!current()) return
        const receipt = dispatch.result?.structuredContent?.receipt
        if (!receipt || dispatch.result?.isError) throw new Error('search not completed')
        const results = await api<Results>('POST', '/lecture-search/results', { receipt })
        if (current()) setHits({ topic: preview.topic_id, items: results.results })
      } finally {
        if (current()) {
          revoke(pending.current)
          pending.current = null
          try {
            await refresh(current)
          } catch {
            // The search outcome itself remains authoritative until the next explicit opening.
          }
        }
      }
    })
  }

  return (
    <section className="space-y-3 border-y border-line px-1 py-4" aria-label="Find a study lecture">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Stuck on a topic?</h3>
          <p className="text-sm text-muted">Prepare a focused syllabus query for YouTube.</p>
        </div>
        <Button aria-expanded={open} onClick={toggle}>
          {open ? 'Close lecture search' : 'Find a lecture'}
        </Button>
      </div>
      {open && (
        <>
          <p className="max-w-prose text-sm text-muted">
            Only the exact query you approve goes to YouTube. Results follow YouTube’s order.
            Relevance does not verify teaching quality or accuracy.
          </p>
          {setup && (
            <div className="text-sm text-muted">
              <p>{setup.remaining_today} local attempts left today</p>
              <p>Resets at 00:00 UTC; YouTube’s own quota is separate.</p>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="block grow text-sm">
              Dedicated YouTube Data API key
              <input
                className={field}
                type="password"
                value={key}
                maxLength={128}
                autoComplete="off"
                disabled={busy}
                onChange={(event) => setKey(event.target.value)}
              />
            </label>
            <Button
              disabled={busy || !/^[A-Za-z0-9_-]{16,128}$/.test(key)}
              onClick={() => {
                clear()
                const value = key
                setKey('')
                void run(async (current) => {
                  await window.jarvis.secrets.set(NAME, value)
                  if (current()) await refresh(current)
                })
              }}
            >
              {setup?.key_set ? 'Replace encrypted key' : 'Save encrypted key'}
            </Button>
            {setup?.key_set && (
              <Button
                disabled={busy}
                onClick={() => {
                  clear()
                  void run(async (current) => {
                    await window.jarvis.secrets.delete(NAME)
                    if (current()) await refresh(current)
                  })
                }}
              >
                Remove key
              </Button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-sm">
              Search syllabus topic
              <select
                className={field}
                value={topicId}
                disabled={busy}
                onChange={(event) => {
                  clear()
                  setTopicId(event.target.value)
                }}
              >
                <option value="">Choose a topic</option>
                {topics.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Search language preference
              <select
                className={field}
                value={language}
                disabled={busy}
                onChange={(event) => {
                  clear()
                  setLanguage(event.target.value === 'hi' ? 'hi' : 'en')
                }}
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
              </select>
            </label>
          </div>
          <Button disabled={busy || !topicId} onClick={previewSearch}>
            Preview exact search
          </Button>
          {preview && (
            <div className="space-y-2 rounded-lg border border-line bg-surface-2 p-3">
              <p className="break-words font-medium">{preview.query}</p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(event) => setApproved(event.target.checked)}
                />
                Send this exact query to YouTube once
              </label>
              <Button
                disabled={!approved || busy || !setup?.key_set || setup.remaining_today === 0}
                onClick={search}
              >
                Search YouTube once
              </Button>
              {!setup?.key_set && (
                <p className="text-sm text-muted">Save the dedicated key first.</p>
              )}
            </div>
          )}
          {notice && <p role="alert">{notice}</p>}
          {hits && (
            <div className="space-y-2">
              <h4 className="font-semibold">Search results from YouTube</h4>
              {!hits.items.length && <p>No results for this query.</p>}
              <ol className="divide-y divide-line rounded-lg border border-line">
                {hits.items.map((hit, index) => (
                  <li key={`${hit.video_id}-${index}`} className="space-y-1 p-3">
                    <p className="break-words font-medium">{hit.title}</p>
                    <p className="break-words text-sm text-muted">{hit.channel}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        className="underline"
                        href={watchUrl(hit.video_id)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Watch on YouTube
                      </a>
                      <Button onClick={() => onChoose(watchUrl(hit.video_id), hits.topic)}>
                        Use link in my queue
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="text-sm text-muted">
                To save a link, write your own label in the queue.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  )
}

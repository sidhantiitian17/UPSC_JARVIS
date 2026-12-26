import { ReportWrong } from '../screens/platform-status'
import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { DailyQuiz } from './daily-quiz'
import { PasteArticle, PastedRow } from './paste-article'
import { SnapshotCard } from './snapshot-card'

type Digest = components['schemas']['DailyDigestOut']
type Story = components['schemas']['DailyStory']

const link = 'font-medium underline decoration-line underline-offset-4 hover:decoration-current'
const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`

function detail(failure: unknown, fallback: string): string {
  const text =
    failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
  return typeof text === 'string' ? text : fallback
}

type Props = {
  day: string
  revision: number
  onLinksChanged: () => void
}

/** Private links and saved text stay hidden while a deletion is unresolved. */
export function DailyDigest(props: Props): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <CurrentDigest key={`${props.day}:${privacyRevision}`} {...props} />
}

function CurrentDigest({ day, revision, onLinksChanged }: Props): React.JSX.Element {
  const [digest, setDigest] = useState<Digest | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<'' | 'ai' | 'link' | 'remove'>('')
  const [showAll, setShowAll] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let current = true
    void api<Digest>('GET', `/current-affairs/daily${day ? `?day=${encodeURIComponent(day)}` : ''}`)
      .then((result) => {
        if (!current) return
        setDigest(result)
        setError('')
      })
      .catch((failure) => {
        if (current) setError(detail(failure, 'Could not load the 35-minute digest.'))
      })
    return () => {
      current = false
    }
  }, [day, revision, attempt])

  async function improve(): Promise<void> {
    if (busy || !digest?.day) return
    setBusy('ai')
    setError('')
    setNotice('')
    try {
      const result = await api<Digest>('POST', '/current-affairs/daily/improve', {
        day: digest.day
      })
      if (!mounted.current) return
      setDigest(result)
      setNotice(result.notice ?? 'Updated by AI. The rule score stays beside each AI score.')
    } catch (failure) {
      if (mounted.current) setError(detail(failure, 'The AI update did not work. Try again.'))
    } finally {
      if (mounted.current) setBusy('')
    }
  }

  async function accept(story: Story, nodeId: string): Promise<void> {
    if (busy) return
    setBusy('link')
    setError('')
    try {
      await api('PUT', '/current-affairs/related/link', {
        source_id: story.source_id,
        url: story.url,
        kind: 'node',
        target_id: nodeId,
        confirm: true
      })
      if (mounted.current) onLinksChanged()
    } catch (failure) {
      if (mounted.current) setError(detail(failure, 'The topic could not be linked. Try again.'))
    } finally {
      if (mounted.current) setBusy('')
    }
  }

  async function remove(id: string): Promise<void> {
    if (busy || !digest?.day) return
    setBusy('remove')
    setError('')
    try {
      await api('DELETE', `/current-affairs/daily/pasted/${digest.day}/${id}`)
      if (mounted.current) setAttempt((old) => old + 1)
    } catch (failure) {
      if (mounted.current)
        setError(detail(failure, 'The snapshot could not be removed. Try again.'))
    } finally {
      if (mounted.current) setBusy('')
    }
  }

  function pasted(result: Digest): void {
    const here = !digest?.day || result.day === digest.day
    if (here) setDigest(result)
    setNotice(
      [
        here
          ? 'Snapshot saved. The article text was not kept.'
          : `Snapshot saved under ${result.day}. Choose that publication date to see it.`,
        result.notice
      ]
        .filter(Boolean)
        .join(' ')
    )
  }

  const stories = digest?.stories ?? []
  const own = digest?.pasted ?? []
  const brief = stories.filter((story) => story.in_brief)
  const rest = stories.length - brief.length
  const everything = showAll || brief.length === 0
  const visible = everything ? stories : brief

  return (
    <Card role="region" aria-label="35-minute digest" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">35-minute digest</h2>
          <p className="mt-1 text-sm text-muted">
            {digest?.day
              ? `${digest.day} IST · ${plural(stories.length, 'story', 'stories')} from ${plural(digest.headline_count, 'headline')}. Grouped like a newspaper, most relevant first.`
              : 'The most relevant stories of a day, then a short quiz.'}
          </p>
        </div>
        {digest && stories.length > 0 && (
          <Button disabled={!!busy || digest.ai_pending === 0} onClick={() => void improve()}>
            {busy === 'ai'
              ? 'Asking the AI…'
              : digest.ai_pending
                ? 'Improve with AI'
                : 'Improved with AI'}
          </Button>
        )}
      </div>
      {error && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          {!digest && <Button onClick={() => setAttempt((old) => old + 1)}>Try again</Button>}
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted">
          {notice}
        </p>
      )}
      {!digest && !error && (
        <p role="status" className="text-sm text-muted">
          Sorting the saved news…
        </p>
      )}
      {digest && stories.length === 0 && own.length === 0 && (
        <p className="text-sm text-muted">Nothing to sort for this day yet.</p>
      )}
      {stories.length > 0 && brief.length === 0 && (
        <p className="text-sm text-muted">
          Nothing here looks relevant to the syllabus, so every story is shown.
        </p>
      )}
      {(digest?.topics ?? []).map((name) => {
        const group = visible.filter((story) => story.snapshot.topic === name)
        const mine = own.filter((story) => story.snapshot.topic === name)
        if (group.length + mine.length === 0) return null
        return (
          <section key={name} aria-label={name}>
            <h3 className="border-b border-line pb-1 text-sm font-semibold">
              {name} <span className="font-normal text-muted">({group.length + mine.length})</span>
            </h3>
            <ol className="divide-y divide-line">
              {mine.map((story) => (
                <PastedRow
                  key={story.id}
                  story={story}
                  busy={!!busy}
                  onRemove={() => void remove(story.id)}
                />
              ))}
              {group.map((story) => (
                <StoryRow
                  key={`${story.source_id}:${story.url}`}
                  story={story}
                  onReported={() => {
                    setDigest(null)
                    setAttempt((n) => n + 1)
                  }}
                  busy={!!busy}
                  onAccept={(nodeId) => void accept(story, nodeId)}
                />
              ))}
            </ol>
          </section>
        )
      })}
      {brief.length > 0 && rest > 0 && (
        <Button aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show only the brief' : `Show all (${rest} more)`}
        </Button>
      )}
      {digest && <PasteArticle day={day || digest.day || ''} onSaved={pasted} />}
      {digest?.day && (digest.weak_topics.length > 0 || digest.unlinked_relevant > 0) && (
        <WeakTopics digest={digest} />
      )}
      {digest?.day && stories.length > 0 && <DailyQuiz key={digest.day} day={digest.day} />}
    </Card>
  )
}

function StoryRow({
  story,
  onReported,
  busy,
  onAccept
}: {
  story: Story
  onReported: () => void
  busy: boolean
  onAccept: (nodeId: string) => void
}): React.JSX.Element {
  const { requestReader } = useGate()
  const [lead, ...others] = story.sources
  // The API puts the member whose text was cited first, even after an AI reorder.
  // A mismatched row must not inherit a citation from another merged headline.
  const hasLead = lead?.source_id === story.source_id && lead.url === story.url
  const { lines, lines_by, keywords } = story.snapshot
  return (
    <li className="min-w-0 space-y-2 py-3">
      <SnapshotCard
        title={story.title}
        url={story.url}
        meta={`${hasLead ? `${lead.source_name} · ` : ''}Relevance ${story.relevance} of 4${
          story.relevance_by === 'ai' ? ` by AI (rules: ${story.rule_relevance})` : ''
        }`}
        lines={lines}
        byAi={lines_by === 'ai'}
        keywords={keywords}
        evidence={
          hasLead
            ? {
                kind: lead.provenance,
                url: lead.url,
                name: lead.source_name,
                savedText: story.publisher_summary
              }
            : null
        }
      />
      {story.read_first.map((gap) => (
        <div key={gap.node_id} className="rounded-lg border border-line p-3 text-sm">
          <p>
            Read this static topic first: <span className="font-medium">{gap.title}</span>
          </p>
          <p className="mt-1 text-xs text-muted">{evidence(gap)}</p>
          {gap.book && (
            <Button
              className="mt-2"
              onClick={() =>
                requestReader({ documentId: gap.book!.document_id, page: gap.book!.page })
              }
            >
              Open {gap.book.title}, page {gap.book.page}
            </Button>
          )}
        </div>
      ))}
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">
          Details
          {others.length > 0 && ` · ${plural(others.length, 'similar headline')} merged`}
          {story.suggested_topics.length > 0 &&
            ` · ${plural(story.suggested_topics.length, 'suggested topic')}`}
        </summary>
        <div className="mt-2 space-y-2">
          <p className="break-words">{story.reason}</p>
          {others.length > 0 && (
            <ul className="space-y-1">
              {others.map((source) => (
                <li key={`${source.source_id}:${source.url}`}>
                  {source.source_name}:{' '}
                  <a className={link} href={source.url} target="_blank" rel="noopener noreferrer">
                    {source.title}
                  </a>
                </li>
              ))}
            </ul>
          )}
          {hasLead && story.publisher_summary && (
            <p className="break-words">Publisher summary: {story.publisher_summary}</p>
          )}
          {story.linked_topics.length > 0 && (
            <p>Your topics: {story.linked_topics.map((topic) => topic.title).join(', ')}</p>
          )}
          {story.suggested_topics.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span>Suggested topics:</span>
              {story.suggested_topics.map((topic) => (
                <Button
                  key={topic.node_id}
                  disabled={busy}
                  aria-label={`Accept topic ${topic.title} for ${story.title}`}
                  onClick={() => onAccept(topic.node_id)}
                >
                  Accept “{topic.title}”{topic.by === 'ai' && ' (AI)'}
                </Button>
              ))}
            </div>
          )}
          <ReportWrong kind="digest" target={story.url} disabled={busy} onReported={onReported} />
        </div>
      </details>
    </li>
  )
}

function evidence(topic: { verified_sessions: number; percent: number | null }): string {
  if (topic.verified_sessions === 0) return 'No verified reading yet.'
  return `${topic.percent}% of your page target has verified reading.`
}

function WeakTopics({ digest }: { digest: Digest }): React.JSX.Element {
  return (
    <details className="rounded-lg border border-line p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        This week: {plural(digest.weak_topics.length, 'news topic')} with weak static reading
      </summary>
      <ul className="mt-2 space-y-1">
        {digest.weak_topics.map((topic) => (
          <li key={topic.node_id}>
            {topic.title} · {plural(topic.headlines, 'headline')} · {evidence(topic)}
          </li>
        ))}
      </ul>
      {digest.unlinked_relevant > 0 && (
        <p className="mt-2 text-xs text-muted">
          {plural(digest.unlinked_relevant, 'relevant headline')} of the last seven days{' '}
          {digest.unlinked_relevant === 1 ? 'has' : 'have'} no accepted topic, so{' '}
          {digest.unlinked_relevant === 1 ? 'it is' : 'they are'} not counted here.
        </p>
      )}
    </details>
  )
}

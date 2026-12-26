import type { components } from '@jarvis/shared'
import { useDigestEvidenceText } from '../i18n/screens/digest-evidence'

type Keyword = components['schemas']['Keyword']
type Line = components['schemas']['SummaryLine']

const link = 'font-medium underline decoration-line underline-offset-4 hover:decoration-current'
const letter = /[\p{L}\p{M}\p{N}]/u

/** Marks the engine's keywords where they stand as whole words; it never adds a word of its own. */
export function Highlighted({
  text,
  keywords
}: {
  text: string
  keywords: Keyword[]
}): React.JSX.Element {
  const words = keywords.map((keyword) => keyword.text).sort((a, b) => b.length - a.length)
  const parts: React.ReactNode[] = []
  let plain = 0
  let at = 0
  while (at < text.length) {
    const word =
      at > 0 && letter.test(text[at - 1]!) && letter.test(text[at]!)
        ? undefined
        : words.find((item) => {
            const next = text[at + item.length]
            return (
              text.startsWith(item, at) &&
              !(next && letter.test(next) && letter.test(item[item.length - 1]!))
            )
          })
    if (!word) {
      at += 1
      continue
    }
    parts.push(text.slice(plain, at))
    parts.push(
      <mark key={at} className="rounded bg-accent/25 font-semibold text-fg">
        {word}
      </mark>
    )
    at += word.length
    plain = at
  }
  parts.push(text.slice(plain))
  return <>{parts}</>
}

type EvidenceSource = { name: string; url: string } & (
  | { kind: 'publisher_feed' | 'owner_supplied_snapshot'; savedText: string | null }
  | { kind: 'pasted' }
)

function sourceEvidence(
  source: EvidenceSource | null,
  quote: string
): (EvidenceSource & { repeated: boolean }) | null {
  if (!source?.name.trim() || !quote.trim()) return null
  try {
    const url = new URL(source.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null
  } catch {
    return null
  }
  // Pasted snapshots retain their checked quotes, not the full text. Do not
  // claim that the linked page or any quote location was verified.
  if (source.kind === 'pasted') return { ...source, repeated: false }
  const start = source.savedText?.indexOf(quote) ?? -1
  if (start < 0) return null
  return { ...source, repeated: (source.savedText?.indexOf(quote, start + 1) ?? -1) >= 0 }
}

/** Headline, source and up to three lines: small enough to skim. */
export function SnapshotCard({
  title,
  url,
  meta,
  lines,
  byAi,
  keywords,
  evidence
}: {
  title: string
  url: string
  meta: string
  lines: Line[]
  byAi: boolean
  keywords: Keyword[]
  evidence: EvidenceSource | null
}): React.JSX.Element {
  const t = useDigestEvidenceText()
  return (
    <div className="min-w-0">
      <a className={`break-words ${link}`} href={url} target="_blank" rel="noopener noreferrer">
        <Highlighted text={title} keywords={keywords} />
      </a>
      <p className="mt-0.5 break-words text-xs text-muted">{meta}</p>
      {byAi && lines.some((line) => sourceEvidence(evidence, line.quote)) && (
        <p className="mt-1 text-xs text-muted">{t('ai')}</p>
      )}
      {lines.length > 0 && (
        <ul className="mt-1 list-disc space-y-1.5 pl-5 text-sm">
          {lines.map((line, index) => {
            const source = sourceEvidence(evidence, line.quote)
            const number = index + 1
            return (
              <li key={`${number}:${line.quote}:${line.text}`} className="break-words">
                {source ? (
                  <>
                    <Highlighted text={line.text} keywords={keywords} />
                    <details className="mt-0.5 text-xs text-muted">
                      <summary className="cursor-pointer font-medium">
                        {t('line', { number })}
                      </summary>
                      <div className="mt-1 space-y-1 border-l border-line pl-2">
                        <p>
                          {t(
                            source.kind === 'pasted'
                              ? 'pasted'
                              : source.kind === 'publisher_feed'
                                ? 'feed'
                                : 'ownerSnapshot',
                            { source: source.name }
                          )}
                        </p>
                        <blockquote className="whitespace-pre-wrap">“{line.quote}”</blockquote>
                        {source.repeated && <p>{t('repeated')}</p>}
                        <p>{t('notChecked')}</p>
                        <a
                          className={link}
                          href={source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {t(source.kind === 'pasted' ? 'pastedLink' : 'sourceLink')}
                        </a>
                      </div>
                    </details>
                  </>
                ) : (
                  <span className="text-xs text-muted">{t('unavailable', { number })}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

import { useInRouterContext, useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import {
  ncertIdentityOfDocument,
  pyqLabel,
  tagsForNcertBook,
  tagsForNcertChapter,
  tagsForNcertPage,
  type NcertDocumentLike,
  type TaggedQuestion
} from '../pyq/lab/ncert-page-tags'

/**
 * Page-wise PYQ markers inside the NCERT reader: the previous-year
 * questions machine-tagged to the page being read, with paragraph/line
 * references and a link back to each question in PYQ Lab. Renders nothing
 * for books the tags do not know, so ordinary reading is unchanged.
 * A whole-book PDF (book-code match only) lists its tagged PYQs by
 * chapter page but claims no exact page in this document: the tagged
 * pdf_page is chapter-internal.
 */
export function NcertPagePyqs({
  doc,
  page,
  onOpenPage
}: {
  doc: NcertDocumentLike | null
  page: number
  onOpenPage: (page: number) => void
}): React.JSX.Element | null {
  const { locale } = useLocale()
  const hindi = locale === 'hi'
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  const inRouter = useInRouterContext()
  if (!doc) return null
  const identity = ncertIdentityOfDocument(doc)
  if (!identity) return null

  const chapterTags = identity.kind === 'chapter' ? tagsForNcertChapter(identity.chapterFile) : []
  const pageTags = identity.kind === 'chapter' ? tagsForNcertPage(identity.chapterFile, page) : []
  const bookTags = identity.kind === 'book' ? tagsForNcertBook(identity.ncertCode) : []
  const markerPages = Array.from(
    new Set(chapterTags.map(({ tag }) => tag.pdf_page).filter((p): p is number => p !== null))
  ).sort((a, b) => a - b)
  const countOn = (p: number): number => chapterTags.filter(({ tag }) => tag.pdf_page === p).length

  const item = ({ questionId, tag }: TaggedQuestion): React.JSX.Element => (
    <li key={questionId} className="flex flex-col gap-1">
      <p>
        <b>{pyqLabel(questionId)}</b>
        {' · '}
        {tag.subject}
        {' · '}
        {tr('paragraph', 'अनुच्छेद')} {tag.paragraph_index_on_page}
        {' · '}
        {tag.line_start === tag.line_end
          ? `${tr('line', 'पंक्ति')} ${tag.line_start}`
          : `${tr('lines', 'पंक्तियाँ')} ${tag.line_start}–${tag.line_end}`}
        {identity.kind === 'book' &&
          ` · ${tag.chapter_file} ${tr('PDF page', 'PDF पृष्ठ')} ${tag.pdf_page}`}
      </p>
      {tag.anchor_short && (
        <p lang="en" className="text-muted">
          “{tag.anchor_short}”
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {inRouter ? (
          <OpenInLabButton
            questionId={questionId}
            label={tr('Open in PYQ Lab', 'PYQ Lab में खोलें')}
          />
        ) : (
          <Button
            onClick={() => {
              window.location.hash = `/pyq?labQuestion=${encodeURIComponent(questionId)}`
            }}
          >
            {tr('Open in PYQ Lab', 'PYQ Lab में खोलें')}
          </Button>
        )}
        <details>
          <summary className="cursor-pointer text-muted">
            {tr('Why this page matters', 'यह पृष्ठ क्यों महत्वपूर्ण है')}
          </summary>
          <p lang="en">{tag.match_reason}</p>
        </details>
      </div>
    </li>
  )

  return (
    <section
      aria-label={tr('PYQs from this NCERT page', 'इस NCERT पृष्ठ से PYQ')}
      className="flex max-h-72 shrink-0 flex-col gap-2 overflow-auto rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <h2 className="font-semibold">
        {identity.kind === 'chapter'
          ? tr(
              `PYQs from this NCERT page (${pageTags.length} on page ${page}, ${chapterTags.length} in this chapter)`,
              `इस NCERT पृष्ठ से PYQ (पृष्ठ ${page} पर ${pageTags.length}, इस अध्याय में ${chapterTags.length})`
            )
          : tr(
              `PYQs tagged to this NCERT book (${bookTags.length})`,
              `इस NCERT पुस्तक से टैग किए PYQ (${bookTags.length})`
            )}
        {' · '}
        <span className="font-normal text-muted">
          {tr('Machine draft — not owner-verified', 'मशीन मसौदा — मालिक-सत्यापित नहीं')}
        </span>
      </h2>
      {identity.kind === 'chapter' && (
        <>
          <div
            className="flex flex-wrap gap-1"
            aria-label={tr('Pages with tagged PYQs', 'टैग किए PYQ वाले पृष्ठ')}
          >
            {markerPages.map((p) => (
              <Button
                key={p}
                aria-pressed={p === page}
                variant={p === page ? 'secondary' : 'ghost'}
                aria-label={tr(
                  `Open page ${p} (${countOn(p)} tagged PYQs)`,
                  `पृष्ठ ${p} खोलें (${countOn(p)} टैग किए PYQ)`
                )}
                onClick={() => onOpenPage(p)}
              >
                {tr('p.', 'पृ.')} {p} ({countOn(p)})
              </Button>
            ))}
          </div>
          {pageTags.length === 0 ? (
            <p className="text-muted">
              {tr(
                'No PYQ is tagged to this page. Use the page markers above to jump to a tagged page.',
                'इस पृष्ठ से कोई PYQ टैग नहीं है। टैग किए पृष्ठ पर जाने के लिए ऊपर के पृष्ठ चिह्न उपयोग करें।'
              )}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">{pageTags.map(item)}</ul>
          )}
        </>
      )}
      {identity.kind === 'book' && (
        <>
          <p className="text-muted">
            {tr(
              'This is the whole book, so exact page markers need the chapter PDF in the library. References below are chapter file + chapter PDF page.',
              'यह पूरी पुस्तक है, इसलिए सटीक पृष्ठ चिह्नों के लिए अध्याय PDF लाइब्रेरी में चाहिए। नीचे संदर्भ अध्याय फ़ाइल + अध्याय PDF पृष्ठ हैं।'
            )}
          </p>
          <ul className="flex flex-col gap-3">{bookTags.map(item)}</ul>
        </>
      )}
    </section>
  )
}

/** Separate component so useNavigate only runs inside a Router (reader tests render bare). */
function OpenInLabButton({
  questionId,
  label
}: {
  questionId: string
  label: string
}): React.JSX.Element {
  const navigate = useNavigate()
  return (
    <Button onClick={() => navigate(`/pyq?labQuestion=${encodeURIComponent(questionId)}`)}>
      {label}
    </Button>
  )
}

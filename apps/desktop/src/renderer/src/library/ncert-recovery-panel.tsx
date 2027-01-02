import { useEffect, useRef, useState } from 'react'
import { useInRouterContext, useNavigate } from 'react-router-dom'
import { REVIEW_MAX_BYTES, REVIEW_PAGE_SIZE, type ReviewCandidate } from './ncert-review-queue'
import { parseNcertReviewQueueFile } from './ncert-semantic-review-bundle'
import {
  api,
  getPyqPapers,
  listDocuments,
  type LibraryDocument,
  type PyqPaper
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { useLocale } from '../i18n/locale-context'
import { screenText, type ScreenCatalogue } from '../i18n/screens/types'
import {
  assertNcertSpan,
  type CheckedPassage,
  type NcertCheckedSpan
} from '../reader/checked-source'
import { ncertTagCounts } from '../pyq/lab/ncert-page-tags'

const en = {
  title: 'NCERT • PYQ paragraph suggestions',
  notice:
    'Private local pilot: select an authorized imported PDF and a local Prelims paper. Suggestions are same-language word matches, not proven sources or a complete corpus.',
  book: 'Local PDF',
  paper: 'Local Prelims paper',
  choose: 'Choose…',
  roster: 'Load question numbers',
  selectAll: 'Select all',
  selected: 'Selected: {count}',
  preview: 'Preview paragraph suggestions',
  receipt: 'Private candidate receipt (metadata JSON)',
  receiptNotice:
    'Choose exactly one local question and PDF. Preview only: no tags are saved or verified.',
  receiptOpen: 'Preview private candidate in Reader',
  queueFile: 'Open private review queue (JSON)',
  queueNotice:
    'Choose a candidate, select its matching local PDF, and load the paper questions. No tag is saved; Reader checks local evidence before opening.',
  queueCount: '{count} review candidates',
  queueNext: 'Next candidates',
  queuePrevious: 'Previous candidates',
  queueUse: 'Use {year} Q{number} · {book} · page {page}',
  queueEmpty: 'No selectable review candidates.',
  queueDirect: 'Independent review label: partial proposition support (not owner verified)',
  queueTopic: 'Independent review label: topic context (not owner verified)',
  queueMachineSource:
    'Question source metadata: machine text matched the frozen source (whitespace convention); local owner comparison still required.',
  queueManualSource:
    'Question source metadata: separately visually supported punctuation proposal, not machine-exact; local owner comparison still required.',
  queueError: 'Invalid or oversized private review queue.',
  queueSelected: 'Selected candidate: {year} Q{number} · {book} · page {page}',
  confirm: 'I am authorized to use these local materials and want to save tentative tags.',
  save: 'Save these suggestions',
  refresh: 'Check saved tags',
  results: 'Preview',
  saved: 'Saved tags',
  suggested: 'Suggested',
  uncertain: 'Uncertain',
  unprocessed: 'Not processed',
  page: 'Page {page}',
  open: 'Recheck exact paragraph',
  reader: 'Open exact paragraph in Reader',
  exactQuestion: 'Exact local transcription; answer is not verified here.',
  ownerQuestion: 'Owner-compared local transcription; topic link is tentative.',
  questionUnavailable:
    'Full question text is unavailable until its local paper source has been independently checked.',
  error: 'The local selection changed or could not be checked. Refresh and try again.',
  stale: '{count} saved tags no longer have current proof.',
  busy: 'Checking local material…',
  noRows: 'No current results. This does not establish that a topic is absent.',
  scope:
    'Native text only, one selected edition, at most 100 local questions. Mains, scanned books, bulk acquisition and semantic accuracy are not included in this recovery pilot.',
  bundled:
    'Bundled NCERT page tags (machine draft, not owner-verified): {tagged} tagged of {total} questions already live in PYQ Lab and in the NCERT reader page panel — no local PDF or paper selection is needed there. This pilot below only checks your own local files.',
  bundledOpen: 'Open bundled NCERT page tags in PYQ Lab',
  openSuggested: 'Open suggested page {page} in Reader'
}
const copy: ScreenCatalogue<keyof typeof en> = {
  en,
  hi: {
    title: 'NCERT • PYQ अनुच्छेद सुझाव',
    notice:
      'निजी स्थानीय जाँच: अनुमति वाली आयातित PDF और स्थानीय Prelims पेपर चुनें। सुझाव समान भाषा के शब्दों पर आधारित हैं, प्रमाणित स्रोत या पूरा संग्रह नहीं।',
    book: 'स्थानीय PDF',
    paper: 'स्थानीय Prelims पेपर',
    choose: 'चुनें…',
    roster: 'सवाल नंबर लोड करें',
    selectAll: 'सभी चुनें',
    selected: 'चुने गए: {count}',
    preview: 'अनुच्छेद सुझाव देखें',
    receipt: 'निजी सुझाव रसीद (मेटाडेटा JSON)',
    receiptNotice:
      'एक स्थानीय सवाल और PDF चुनें। केवल पूर्वावलोकन: कोई टैग सहेजा या सत्यापित नहीं होगा।',
    receiptOpen: 'Reader में निजी सुझाव देखें',
    queueFile: 'निजी समीक्षा सूची खोलें (JSON)',
    queueNotice:
      'एक सुझाव और उसकी स्थानीय PDF चुनें, फिर पेपर के सवाल लोड करें। कोई टैग नहीं सहेजा जाएगा; Reader स्थानीय प्रमाण जाँचेगा।',
    queueCount: '{count} समीक्षा सुझाव',
    queueNext: 'अगले सुझाव',
    queuePrevious: 'पिछले सुझाव',
    queueUse: '{year} Q{number} · {book} · पृष्ठ {page} चुनें',
    queueEmpty: 'चुनने के लिए कोई समीक्षा सुझाव नहीं है।',
    queueDirect: 'स्वतंत्र समीक्षा का लेबल: कथन का आंशिक समर्थन (मालिक से सत्यापित नहीं)',
    queueTopic: 'स्वतंत्र समीक्षा का लेबल: विषय संदर्भ (मालिक से सत्यापित नहीं)',
    queueMachineSource:
      'सवाल स्रोत मेटाडेटा: मशीन टेक्स्ट तय स्रोत से मिला (खाली स्थान के नियम के अनुसार); स्थानीय मालिक तुलना अभी ज़रूरी है।',
    queueManualSource:
      'सवाल स्रोत मेटाडेटा: विराम चिह्न का अलग दृश्य-जाँचा सुझाव, मशीन का सटीक मिलान नहीं; स्थानीय मालिक तुलना अभी ज़रूरी है।',
    queueError: 'निजी समीक्षा सूची अमान्य या बहुत बड़ी है।',
    queueSelected: 'चुना सुझाव: {year} Q{number} · {book} · पृष्ठ {page}',
    confirm:
      'मुझे इन स्थानीय सामग्रियों के उपयोग की अनुमति है और मैं अस्थायी टैग सहेजना चाहता हूँ।',
    save: 'ये सुझाव सहेजें',
    refresh: 'सहेजे टैग जाँचें',
    results: 'पूर्वावलोकन',
    saved: 'सहेजे टैग',
    suggested: 'सुझाव',
    uncertain: 'अनिश्चित',
    unprocessed: 'जाँच बाकी',
    page: 'पृष्ठ {page}',
    open: 'सटीक अनुच्छेद फिर जाँचें',
    reader: 'Reader में सटीक अनुच्छेद खोलें',
    exactQuestion: 'स्थानीय सटीक टेक्स्ट; उत्तर यहाँ सत्यापित नहीं है।',
    ownerQuestion: 'मालिक द्वारा तुलना किया गया स्थानीय टेक्स्ट; विषय संबंध अस्थायी है।',
    questionUnavailable: 'स्थानीय पेपर का स्वतंत्र स्रोत-जाँच होने तक पूरा सवाल उपलब्ध नहीं है।',
    error: 'स्थानीय चयन बदल गया या उसकी जाँच नहीं हो सकी। फिर लोड करके प्रयास करें।',
    stale: '{count} सहेजे गए टैग का मौजूदा प्रमाण नहीं है।',
    busy: 'स्थानीय सामग्री जाँची जा रही है…',
    noRows: 'मौजूदा नतीजे नहीं हैं। इसका अर्थ यह नहीं कि विषय मौजूद नहीं है।',
    scope:
      'केवल मूल टेक्स्ट, एक चुना संस्करण, अधिकतम 100 स्थानीय सवाल। इस रिकवरी जाँच में Mains, स्कैन की गई किताबें, एक साथ डाउनलोड और अर्थ-आधारित सटीकता शामिल नहीं हैं।',
    bundled:
      'बंडल NCERT पृष्ठ टैग (मशीन मसौदा, मालिक-सत्यापित नहीं): {total} सवालों में से {tagged} टैग किए गए PYQ Lab और NCERT Reader के पृष्ठ पैनल में पहले से हैं — वहाँ स्थानीय PDF या पेपर चुनना ज़रूरी नहीं। नीचे की यह जाँच केवल आपकी स्थानीय फ़ाइलों के लिए है।',
    bundledOpen: 'PYQ Lab में बंडल NCERT पृष्ठ टैग खोलें',
    openSuggested: 'सुझाया पृष्ठ {page} Reader में खोलें'
  }
}

type Roster = { question_id: string; year: number; paper: string; number: number }
type Row = {
  question_id: string
  year: number | null
  paper: string | null
  number: number | null
  status: 'suggested' | 'uncertain' | 'unprocessed'
  page: number | null
  chunk_id: number | null
  ordinal: number | null
  source_digest: string | null
}
type Preview = {
  digest: string
  document_id: number
  book_sha256: string
  rows: Row[]
  method: string
  coverage: string
}
type Saved = { rows: Row[]; stale: number }
type LocalQuestion = {
  stem: string
  options: Record<string, string>
  proof: 'exact-local-transcription' | 'owner-compared-local'
  paper_sha256: string
  page: number
}
const id = /^[a-f0-9]{64}$/

export function NcertRecoveryPanel(): React.JSX.Element | null {
  const gate = useGate()
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain) return null
  return <ActivePanel key={`${gate.gateRevision}:${gate.privacyRevision}`} />
}

function ActivePanel(): React.JSX.Element {
  const { locale } = useLocale()
  const { requestReader, privacyRevision } = useGate()
  const t = (key: keyof typeof en, vars?: Record<string, string | number>): string =>
    screenText(copy, locale, key, vars)
  const [docs, setDocs] = useState<LibraryDocument[]>([])
  const [papers, setPapers] = useState<PyqPaper[]>([])
  const [doc, setDoc] = useState(0)
  const [paperIndex, setPaperIndex] = useState(-1)
  const [roster, setRoster] = useState<Roster[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [receipt, setReceipt] = useState('')
  const [reviewQueue, setReviewQueue] = useState<ReviewCandidate[] | null>(null)
  const [queuePage, setQueuePage] = useState(0)
  const [queueCandidate, setQueueCandidate] = useState<ReviewCandidate | null>(null)
  const [queueError, setQueueError] = useState(false)
  const queueRead = useRef(0)
  const [opened, setOpened] = useState<{
    passage: CheckedPassage
    question: LocalQuestion | null
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const epoch = useRef(0)
  const inflight = useRef(false)

  useEffect(() => {
    const token = ++epoch.current
    void Promise.all([listDocuments(), getPyqPapers()])
      .then(([documents, allPapers]) => {
        if (token !== epoch.current) return
        setDocs(documents.filter((d) => !d.scanned && d.chunks > 0 && (d.page_count ?? 0) > 0))
        setPapers(allPapers.filter((p) => p.phase === 'prelims'))
      })
      .catch(() => {
        if (token === epoch.current) setError(true)
      })
    const cancelPending = (): void => {
      epoch.current += 1
      queueRead.current += 1
    }
    return cancelPending
  }, [])

  function invalidate(): void {
    epoch.current++
    inflight.current = false
    setBusy(false)
    setPreview(null)
    setConfirmed(false)
    setOpened(null)
    setError(false)
  }

  async function run(work: (live: () => boolean) => Promise<void>): Promise<void> {
    if (inflight.current) return
    inflight.current = true
    setBusy(true)
    setError(false)
    setOpened(null)
    const token = ++epoch.current
    const live = (): boolean => token === epoch.current
    try {
      await work(live)
    } catch {
      if (live()) setError(true)
    } finally {
      if (live()) {
        inflight.current = false
        setBusy(false)
      }
    }
  }

  const paper = papers[paperIndex]
  const request = { document_id: doc, question_ids: selected }

  async function loadReviewQueue(file: File | undefined): Promise<void> {
    const token = ++queueRead.current
    invalidate()
    setReviewQueue(null)
    setQueueCandidate(null)
    setReceipt('')
    setQueuePage(0)
    setQueueError(false)
    if (!file) return
    try {
      if (file.size > REVIEW_MAX_BYTES) throw new Error('Queue too large')
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('File read failed'))
        reader.onload = () => {
          try {
            if (!(reader.result instanceof ArrayBuffer)) throw new Error('File read failed')
            resolve(new TextDecoder('utf-8', { fatal: true }).decode(reader.result))
          } catch (error) {
            reject(error)
          }
        }
        reader.readAsArrayBuffer(file)
      })
      const candidates = await parseNcertReviewQueueFile(text)
      if (token === queueRead.current) setReviewQueue(candidates)
    } catch {
      if (token === queueRead.current) setQueueError(true)
    }
  }

  function chooseQueueCandidate(candidate: ReviewCandidate): void {
    invalidate()
    setQueueCandidate(candidate)
    setReceipt(JSON.stringify(candidate.receipt))
    const next = papers.findIndex((p) => p.year === candidate.year && p.paper === 'gs-paper-1')
    if (next !== paperIndex) {
      setPaperIndex(next)
      setRoster([])
      setSelected([])
    } else {
      const row = roster.find(
        (r) =>
          r.year === candidate.year && r.paper === 'gs-paper-1' && r.number === candidate.number
      )
      setSelected(row ? [row.question_id] : [])
    }
  }

  function loadRoster(): void {
    if (!paper) return
    setRoster([])
    setSelected([])
    setPreview(null)
    setConfirmed(false)
    void run(async (live) => {
      const result = await api<{ rows: Roster[] }>(
        'GET',
        `/ncert-tags/roster?year=${paper.year}&paper=${encodeURIComponent(paper.paper)}`
      )
      if (!Array.isArray(result.rows) || result.rows.length > 100) throw new Error('Roster changed')
      if (live()) {
        setRoster(result.rows)
        if (queueCandidate) {
          const matches = result.rows.filter(
            (r) =>
              r.year === queueCandidate.year &&
              r.paper === 'gs-paper-1' &&
              r.number === queueCandidate.number
          )
          setSelected(matches.length === 1 ? [matches[0].question_id] : [])
        }
      }
    })
  }

  function generate(): void {
    if (!doc || !selected.length) return
    setPreview(null)
    setConfirmed(false)
    void run(async (live) => {
      const result = await api<Preview>('POST', '/ncert-tags/preview', request)
      if (result.document_id !== doc || !id.test(result.digest) || !id.test(result.book_sha256))
        throw new Error('Selection changed')
      if (live()) setPreview(result)
    })
  }

  function previewReceipt(): void {
    if (!doc || selected.length !== 1 || !receipt.trim() || receipt.length > 10000) return
    void run(async (live) => {
      const metadata: unknown = JSON.parse(receipt)
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
        throw new Error('Invalid receipt')
      const fields = metadata as Record<string, unknown>
      const hashes = [
        'question_text_sha256',
        'question_version_id',
        'query_sha256',
        'paper_sha256',
        'pdf_sha256',
        'paragraph_text_sha256'
      ]
      const pageNumbers = ['question_page', 'page']
      // Accept exactly the ten compact fields. Local IDs and revision fences belong to the app.
      if (
        Object.keys(fields).length !== 10 ||
        typeof fields.external_question_id !== 'string' ||
        !/^UPSC-CSE-PRELIMS-[0-9]{4}-GS1-EN-[0-9]{3}$/.test(fields.external_question_id) ||
        typeof fields.version_origin !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(fields.version_origin) ||
        !hashes.every((k) => typeof fields[k] === 'string' && id.test(fields[k])) ||
        !pageNumbers.every((k) => {
          const n = fields[k]
          return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100000
        })
      )
        throw new Error('Invalid receipt metadata')
      if (queueCandidate) {
        const matches = roster.filter(
          (r) =>
            r.question_id === selected[0] &&
            r.year === queueCandidate.year &&
            r.paper === 'gs-paper-1' &&
            r.number === queueCandidate.number
        )
        if (
          matches.length !== 1 ||
          paper?.year !== queueCandidate.year ||
          paper?.paper !== 'gs-paper-1'
        )
          throw new Error('Queue selection changed')
      }
      const request = { ...fields, document_id: doc, question_id: selected[0] }
      const result = await api<{
        classification: string
        passage: CheckedPassage
        selected_quote: string
        app_question_revision: string
        checked_span?: NcertCheckedSpan | null
      }>('POST', '/ncert-tags/receipt-preview', request)
      const p = result.passage
      if (
        result.classification !== 'uncertain_candidate' ||
        p.document_id !== doc ||
        p.book_sha256 !== fields.pdf_sha256 ||
        p.page !== fields.page ||
        !id.test(p.source_digest) ||
        !id.test(result.app_question_revision) ||
        typeof result.selected_quote !== 'string' ||
        !result.selected_quote.trim()
      )
        throw new Error('Receipt changed')
      if (result.checked_span) assertNcertSpan(result.checked_span, p, result.selected_quote)
      else if (!p.quote.includes(result.selected_quote)) throw new Error('Receipt changed')
      if (live())
        requestReader({
          documentId: doc,
          page: p.page,
          citation: {
            ...p,
            ncert_receipt_reference: {
              request: { ...request, expected_app_revision: result.app_question_revision },
              selected_quote: result.selected_quote,
              privacy_revision: privacyRevision,
              app_question_revision: result.app_question_revision,
              ...(result.checked_span ? { checked_span: result.checked_span } : {})
            }
          }
        })
    })
  }

  function install(): void {
    if (!preview || !confirmed) return
    const accepted = preview
    setConfirmed(false)
    void run(async (live) => {
      const result = await api<Preview>('POST', '/ncert-tags/install', {
        ...request,
        digest: accepted.digest,
        confirmed: true
      })
      if (result.document_id !== doc || result.book_sha256 !== accepted.book_sha256)
        throw new Error('Edition changed')
      if (!live()) return
      setPreview(null)
      const current = await api<Saved>('GET', `/ncert-tags/document/${doc}`)
      if (live()) setSaved(current)
    })
  }

  function refresh(): void {
    if (!doc) return
    setSaved(null)
    void run(async (live) => {
      const result = await api<Saved>('GET', `/ncert-tags/document/${doc}`)
      if (live()) setSaved(result)
    })
  }

  function open(row: Row): void {
    if (row.status !== 'suggested' || !row.page || !row.source_digest) return
    void run(async (live) => {
      const result = await api<{
        row: Row
        passage: CheckedPassage
        question: LocalQuestion | null
      }>('POST', '/ncert-tags/open', { document_id: doc, question_id: row.question_id })
      const p = result.passage
      if (
        result.row.question_id !== row.question_id ||
        p.document_id !== doc ||
        p.page !== row.page ||
        p.chunk_id !== row.chunk_id ||
        p.ordinal !== row.ordinal ||
        p.source_digest !== row.source_digest ||
        !id.test(p.book_sha256) ||
        !p.quote.trim()
      )
        throw new Error('Passage changed')
      const q = result.question
      if (
        q &&
        (!['exact-local-transcription', 'owner-compared-local'].includes(q.proof) ||
          !id.test(q.paper_sha256) ||
          typeof q.stem !== 'string' ||
          !q.stem.trim() ||
          !q.options ||
          !['a', 'b', 'c', 'd'].every(
            (k) => typeof q.options[k] === 'string' && q.options[k].trim()
          ))
      )
        throw new Error('Question proof changed')
      if (live()) setOpened({ passage: p, question: q ?? null })
    })
  }

  function rows(items: Row[], savedRows: boolean, documentId?: number): React.JSX.Element {
    return items.length === 0 ? (
      <p>{t('noRows')}</p>
    ) : (
      <ul className="space-y-1">
        {items.map((row) => (
          <li key={row.question_id} className="break-words border-b border-line py-1">
            {row.year ?? '?'} · {row.paper ?? '?'} · Q{row.number ?? '?'} · {t(row.status)}
            {row.page !== null && <> · {t('page', { page: row.page })}</>}
            {savedRows && row.status === 'suggested' && row.page !== null && (
              <Button className="ml-2" disabled={busy} onClick={() => open(row)}>
                {t('open')}
              </Button>
            )}
            {!savedRows && row.status === 'suggested' && row.page !== null && (
              <Button
                className="ml-2"
                disabled={busy}
                onClick={() =>
                  requestReader({ documentId: documentId ?? doc, page: row.page as number })
                }
              >
                {t('openSuggested', { page: row.page })}
              </Button>
            )}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <Card className="space-y-3 text-sm p-4">
      <h2 className="font-semibold text-xl">{t('title')}</h2>
      <p>{t('notice')}</p>
      <p className="text-muted">{t('scope')}</p>
      <section className="space-y-2 rounded-lg border border-line p-3">
        <p>
          {t('bundled', {
            tagged: ncertTagCounts().tagged,
            total: ncertTagCounts().total
          })}
        </p>
        <BundledTagsButton label={t('bundledOpen')} />
      </section>
      <label className="block">
        {t('book')}
        <select
          className="mt-1 block min-h-10 w-full rounded-lg border border-line bg-app-bg px-3 text-fg"
          disabled={busy}
          value={doc}
          onChange={(e) => {
            invalidate()
            setDoc(Number(e.target.value))
            setSaved(null)
          }}
        >
          <option value={0}>{t('choose')}</option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {t('paper')}
        <select
          className="mt-1 block min-h-10 w-full rounded-lg border border-line bg-app-bg px-3 text-fg"
          disabled={busy}
          value={paperIndex}
          onChange={(e) => {
            invalidate()
            setPaperIndex(Number(e.target.value))
            setRoster([])
            setSelected([])
          }}
        >
          <option value={-1}>{t('choose')}</option>
          {papers.map((p, i) => (
            <option key={p.year + ':' + p.paper} value={i}>
              {p.year} · {p.paper}
            </option>
          ))}
        </select>
      </label>
      <Button disabled={busy || !paper} onClick={loadRoster}>
        {t('roster')}
      </Button>
      {roster.length > 0 && (
        <>
          <Button
            disabled={busy}
            onClick={() => {
              invalidate()
              setSelected(roster.map((q) => q.question_id))
            }}
          >
            {t('selectAll')}
          </Button>
          <p>{t('selected', { count: selected.length })}</p>
          <div className="max-h-44 overflow-auto space-y-1">
            {roster.map((q) => (
              <label key={q.question_id} className="block">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selected.includes(q.question_id)}
                  onChange={(e) => {
                    invalidate()
                    setSelected((prev) =>
                      e.target.checked
                        ? [...prev, q.question_id]
                        : prev.filter((v) => v !== q.question_id)
                    )
                  }}
                />{' '}
                Q{q.number}
              </label>
            ))}
          </div>
        </>
      )}
      <Button disabled={busy || !doc || !selected.length} onClick={generate}>
        {t('preview')}
      </Button>
      <section className="space-y-2">
        <p>{t('queueNotice')}</p>
        <label className="flex flex-col items-start gap-2">
          {t('queueFile')}
          <input
            className="max-w-full text-sm file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-line file:bg-control file:px-4 file:font-semibold file:text-fg"
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              void loadReviewQueue(e.currentTarget.files?.[0])
              e.currentTarget.value = ''
            }}
          />
        </label>
        {queueError && <p role="alert">{t('queueError')}</p>}
        {reviewQueue !== null && (
          <>
            <p>{t('queueCount', { count: reviewQueue.length })}</p>
            {queueCandidate && (
              <p>
                {t('queueSelected', {
                  year: queueCandidate.year,
                  number: queueCandidate.number,
                  book: queueCandidate.bookCode,
                  page: queueCandidate.receipt.page
                })}
                {queueCandidate.independentReview && (
                  <>
                    {' '}
                    ·{' '}
                    {t(
                      queueCandidate.independentReview === 'partial-direct'
                        ? 'queueDirect'
                        : 'queueTopic'
                    )}
                  </>
                )}
                {queueCandidate.transcriptProvenance && (
                  <>
                    {' '}
                    ·{' '}
                    {t(
                      queueCandidate.transcriptProvenance.lane === 'machine-whitespace-exact'
                        ? 'queueMachineSource'
                        : 'queueManualSource'
                    )}
                  </>
                )}
              </p>
            )}
            {reviewQueue.length === 0 ? (
              <p>{t('queueEmpty')}</p>
            ) : (
              <ul className="max-h-64 overflow-auto space-y-1">
                {reviewQueue
                  .slice(queuePage * REVIEW_PAGE_SIZE, (queuePage + 1) * REVIEW_PAGE_SIZE)
                  .map((candidate, i) => (
                    <li key={queuePage * REVIEW_PAGE_SIZE + i}>
                      <Button disabled={busy} onClick={() => chooseQueueCandidate(candidate)}>
                        {t('queueUse', {
                          year: candidate.year,
                          number: candidate.number,
                          book: candidate.bookCode,
                          page: candidate.receipt.page
                        })}
                      </Button>
                      {candidate.independentReview && (
                        <p className="text-xs text-muted">
                          {t(
                            candidate.independentReview === 'partial-direct'
                              ? 'queueDirect'
                              : 'queueTopic'
                          )}
                        </p>
                      )}
                      {candidate.transcriptProvenance && (
                        <p className="text-xs text-muted">
                          {t(
                            candidate.transcriptProvenance.lane === 'machine-whitespace-exact'
                              ? 'queueMachineSource'
                              : 'queueManualSource'
                          )}
                        </p>
                      )}
                    </li>
                  ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Button disabled={busy || queuePage === 0} onClick={() => setQueuePage((p) => p - 1)}>
                {t('queuePrevious')}
              </Button>
              <Button
                disabled={busy || (queuePage + 1) * REVIEW_PAGE_SIZE >= reviewQueue.length}
                onClick={() => setQueuePage((p) => p + 1)}
              >
                {t('queueNext')}
              </Button>
            </div>
          </>
        )}
        <p>{t('receiptNotice')}</p>
        <label className="block">
          {t('receipt')}
          <textarea
            className="mt-1 block min-h-24 w-full rounded-lg border border-line bg-app-bg px-3 py-2 text-fg"
            maxLength={10000}
            value={receipt}
            disabled={busy}
            onChange={(e) => {
              invalidate()
              setQueueCandidate(null)
              setReceipt(e.target.value)
            }}
          />
        </label>
        <Button
          disabled={busy || !doc || selected.length !== 1 || !receipt.trim()}
          onClick={previewReceipt}
        >
          {t('receiptOpen')}
        </Button>
      </section>
      {preview && (
        <section className="space-y-2">
          <h3 className="font-medium">{t('results')}</h3>
          {rows(preview.rows, false, preview.document_id)}
          <p className="text-xs break-all">SHA-256: {preview.book_sha256}</p>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />{' '}
            {t('confirm')}
          </label>
          <Button
            disabled={busy || !confirmed || !preview.rows.some((row) => row.status === 'suggested')}
            onClick={install}
          >
            {t('save')}
          </Button>
        </section>
      )}
      <Button disabled={busy || !doc} onClick={refresh}>
        {t('refresh')}
      </Button>
      {saved && (
        <section className="space-y-2">
          <h3 className="font-medium">{t('saved')}</h3>
          {saved.stale > 0 && <p>{t('stale', { count: saved.stale })}</p>}
          {rows(saved.rows, true)}
        </section>
      )}
      {opened && (
        <section className="space-y-2">
          <blockquote className="border-l-2 border-line p-2 break-words">
            {opened.passage.quote}
          </blockquote>
          {opened.question ? (
            <div className="space-y-1">
              <p>
                {t(
                  opened.question.proof === 'exact-local-transcription'
                    ? 'exactQuestion'
                    : 'ownerQuestion'
                )}
              </p>
              <p>{opened.question.stem}</p>
              <ol>
                {['a', 'b', 'c', 'd'].map((k) => (
                  <li key={k}>
                    {k}. {opened.question?.options[k]}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <p>{t('questionUnavailable')}</p>
          )}
          <Button
            onClick={() =>
              requestReader({
                documentId: opened.passage.document_id,
                page: opened.passage.page,
                citation: opened.passage
              })
            }
          >
            {t('reader')}
          </Button>
        </section>
      )}
      {busy && <p role="status">{t('busy')}</p>}
      {error && <p role="alert">{t('error')}</p>}
    </Card>
  )
}

/** Bundled page tags live in PYQ Lab practice; deep-link straight there. */
function BundledTagsButton({ label }: { label: string }): React.JSX.Element {
  const inRouter = useInRouterContext()
  return inRouter ? (
    <RoutedBundledTagsButton label={label} />
  ) : (
    <Button
      onClick={() => {
        window.location.hash = '/pyq?lab=1'
      }}
    >
      {label}
    </Button>
  )
}

function RoutedBundledTagsButton({ label }: { label: string }): React.JSX.Element {
  const navigate = useNavigate()
  return <Button onClick={() => navigate('/pyq?lab=1')}>{label}</Button>
}

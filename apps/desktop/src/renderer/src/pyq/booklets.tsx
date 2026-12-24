import { useState } from 'react'
import { api } from '../api/client'
import { bookletKeys } from './booklet-keys'
import { solutions } from './solutions'
import type { Attempt } from './practice-model'

export function Booklets({ hindi, open }: {
  hindi: boolean
  open: (file: File, book: string) => void
}) {
  const [year, setYear] = useState(2025)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const tr = (en: string, hi: string): string => hindi ? hi : en

  async function load(kind: string): Promise<void> {
    const book = kind + String(year).slice(-2)
    setBusy(true)
    setError(false)
    try {
      const { base64 } = await api<{base64: string}>('GET', '/pyq/booklets/' + book + '/file')
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
      const label = kind === 'gs' ? 'GS I' : 'CSAT'
      open(new File([bytes], 'UPSC ' + year + ' ' + label + '.pdf', {type: 'application/pdf'}), book)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <fieldset disabled={busy} className="practice-panel">
    <strong>{tr('Original papers · Hindi & English', 'मूल प्रश्नपत्र · हिन्दी और अंग्रेज़ी')}</strong>
    <div className="config">
      <select aria-label={tr('Booklet year','प्रश्नपत्र वर्ष')} value={year} onChange={e => setYear(+e.target.value)}>
        {Array.from({ length: 11 }, (_, i) => <option key={i}>{2026-i}</option>)}
      </select>
      <button onClick={() => void load('gs')}>GS I · 100</button>
      <button onClick={() => void load('cs')}>CSAT · 80</button>
    </div>
    <p>{busy ? tr('Checking the PDF…','पीडीएफ की जाँच जारी है…') :
      tr('Downloads once from UPSC. Only 2025 has verified scoring. Pages include both languages.',
        'पहली बार यूपीएससी से डाउनलोड होगा। केवल 2025 के लिए सत्यापित अंक उपलब्ध हैं। दोनों भाषाओं के पृष्ठ शामिल हैं।')}</p>
    {error && <p role="alert">{tr('Could not load a verified copy. Try again.', 'सत्यापित प्रति नहीं मिली। फिर कोशिश करें।')}</p>}
  </fieldset>
}

export function SheetReview({ attempt, hindi }: { attempt: Attempt; hindi: boolean }) {
  const book = attempt.ids[0]?.split('-')[0]
  const key = book ? bookletKeys[book] : undefined
  const worked = attempt.ids.filter(id => solutions[id]).length
  return <>
    {book && /^(cs|gs)\d\d$/.test(book) && <p>
      {hindi ? 'विस्तृत हल' : 'Worked solutions'} · {worked}/{attempt.ids.length}
      {!key && (hindi ? ' · उत्तर कुंजी उपलब्ध नहीं' : ' · Key unavailable')}
    </p>}
    {key && <details>
      <summary>{key.official ? (hindi ? 'यूपीएससी की अंतिम कुंजी' : 'UPSC final key') :
        (hindi ? 'अन्य साइट की प्रति · केवल संदर्भ' : 'Mirror · reference only')} · {key.series}</summary>
      {key.url}<br />SHA-256 {key.sha256}
    </details>}
    {attempt.ids.map((id, index) => {
      const solution = solutions[id]
      const letter = attempt.keys[id]?.toUpperCase() ?? key?.letters[index]
      return <div key={id}>
        {id} · {attempt.picks[id]?.toUpperCase() || '—'}
        {letter && ' / ' + (letter === 'X' ? (hindi ? 'हटाया गया' : 'Dropped') : letter)}
        {solution && <details><summary>{hindi ? 'विस्तृत हल' : 'Worked solution'}</summary>
          <p>{solution[hindi ? 1 : 0]}</p>
        </details>}
      </div>
    })}
  </>
}

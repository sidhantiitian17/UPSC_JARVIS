import { bookletKeys } from './booklet-keys'
import type { Attempt } from './lab-model'
import { solutions } from './solutions'

/** Answers, the official key where one exists, and written working for a booklet or test. */
export function SheetReview({
  attempt,
  hindi,
  solutionHindi,
  study = false
}: {
  attempt: Attempt
  hindi: boolean
  solutionHindi: boolean
  study?: boolean
}): React.JSX.Element {
  const tr = (en: string, hi: string): string => (hindi ? hi : en)
  const book = /^(gs|cs)\d\d-/.test(attempt.ids[0] ?? '') ? attempt.ids[0].split('-')[0] : null
  const key = book ? bookletKeys[book] : undefined
  const worked = attempt.ids.filter((id) => solutions[id]).length
  return (
    <div className="flex flex-col gap-2 text-sm">
      {book && !key && (
        <p>
          {tr(
            'No official key is available here, so this paper is not scored.',
            'आधिकारिक उत्तर कुंजी उपलब्ध नहीं है, इसलिए इस प्रश्नपत्र के अंक नहीं जुड़ते।'
          )}
        </p>
      )}
      {key && (
        <details>
          <summary className="cursor-pointer">
            {tr('UPSC final key, Series A', 'यूपीएससी की अंतिम कुंजी, शृंखला A')}
          </summary>
          <p className="break-all text-muted">
            {tr(
              'Read by OCR, then checked against the official page.',
              'ओसीआर से पढ़कर आधिकारिक पृष्ठ से मिलाई गई।'
            )}
            <br />
            {key.url}
            <br />
            SHA-256 {key.sha256}
          </p>
        </details>
      )}
      {worked > 0 && (
        <p className="text-muted">
          {tr(
            `${worked} worked solutions. They are unofficial and may contain mistakes.`,
            `${worked} विस्तृत हल। ये आधिकारिक नहीं हैं और इनमें त्रुटि हो सकती है।`
          )}
        </p>
      )}
      <ol className="flex flex-col">
        {attempt.ids.map((id, i) => {
          const pick = attempt.picks[id]
          const answer = attempt.keys[id] ?? (study ? key?.letters[i]?.toLowerCase() : undefined)
          const solution = solutions[id]
          return (
            <li key={id} className="border-b border-line py-1.5 last:border-0">
              <span className="font-semibold">{book || id.startsWith('PDF-') ? i + 1 : id}</span>
              {!study && (
                <span>
                  {' · '}
                  {tr('You', 'आप')}: {pick?.toUpperCase() ?? tr('skipped', 'छोड़ा')}
                </span>
              )}
              {answer && (
                <span>
                  {' · '}
                  {tr('Key', 'कुंजी')}: {answer.toUpperCase()}
                </span>
              )}
              {!study && pick && answer && (
                <span className={pick === answer ? 'text-success' : 'text-danger'}>
                  {' · '}
                  {pick === answer ? tr('Correct', 'सही') : tr('Wrong', 'गलत')}
                </span>
              )}
              {solution && (
                <details>
                  <summary className="cursor-pointer text-muted">
                    {tr('Worked solution', 'विस्तृत हल')}
                  </summary>
                  <p lang={solutionHindi ? 'hi' : 'en'}>{solution[solutionHindi ? 1 : 0]}</p>
                </details>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

import type { ReactNode } from 'react'

/**
 * A printed UPSC question-paper sheet (specs/exam-paper-look.feature).
 * Deliberately theme-independent: a real paper is black serif print on a
 * pale sheet whatever look the app chrome wears, so the sheet carries its
 * own colours. Callers own the words — heading, honesty note, meta and
 * instructions are derived from the actual question data, never invented
 * here. App-only material (NCERT tag proof, notes, answer drafts) stays
 * outside or visually separate from the printed sheet.
 */
const PAPER_FONT = "'Source Serif 4 Variable', 'Noto Sans Devanagari', Georgia, serif"

export function ExamPaper({
  ariaLabel,
  title,
  subtitle,
  note,
  meta = [],
  instructionsHeading,
  instructions = [],
  footer,
  children
}: {
  ariaLabel: string
  /** Centred paper heading, e.g. "CIVIL SERVICES (PRELIMINARY) EXAMINATION, 2024". */
  title: string
  /** Centred paper name under the heading, e.g. "GENERAL STUDIES PAPER-I". */
  subtitle?: string
  /** Honest provenance line (practice set, mixed years, not official). */
  note?: string
  /** Printed meta row: time allowed, maximum marks — only when known. */
  meta?: { label: string; value: string }[]
  instructionsHeading?: string
  instructions?: string[]
  /** End mark, e.g. "— End of this practice set —"; omit while more is hidden. */
  footer?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <section
      aria-label={ariaLabel}
      data-exam-paper=""
      className="min-w-0 rounded-[2px] border border-[#d8d2c0] bg-[#fffdf4] px-4 py-6 text-[#191919] shadow-[0_2px_14px_rgb(0_0_0/0.35)] sm:px-8 sm:py-8"
      style={{ fontFamily: PAPER_FONT }}
    >
      <header className="text-center">
        <h2 className="text-lg font-bold tracking-wide uppercase sm:text-xl">{title}</h2>
        {subtitle && <p className="mt-1 text-base font-bold tracking-wide uppercase">{subtitle}</p>}
        {note && <p className="mt-2 text-[0.8125rem] text-[#5c574a] italic">{note}</p>}
      </header>
      {meta.length > 0 && (
        <div className="mt-4 flex flex-wrap justify-between gap-x-6 gap-y-1 text-[0.9375rem] font-semibold">
          {meta.map((item) => (
            <span key={item.label}>
              {item.label}: {item.value}
            </span>
          ))}
        </div>
      )}
      <div aria-hidden="true" className="mt-3 border-t-[3px] border-double border-[#191919]" />
      {instructions.length > 0 && (
        <div className="mt-3 border-b border-[#191919] pb-3 text-[0.9375rem] leading-relaxed">
          {instructionsHeading && (
            <p className="font-bold tracking-wide uppercase">{instructionsHeading}</p>
          )}
          <ol className="mt-1 list-decimal space-y-0.5 pl-6">
            {instructions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </div>
      )}
      <div className="flex min-w-0 flex-col">{children}</div>
      {footer && (
        <p className="mt-6 border-t border-[#191919] pt-3 text-center text-[0.9375rem] font-semibold">
          {footer}
        </p>
      )}
    </section>
  )
}

/**
 * One Mains question as the printed paper carries it: "Q.1" hanging number,
 * the prompt, "(Answer in 150 words)" after it and the marks alone at the
 * right margin.
 */
export function PaperMainsQuestion({
  number,
  prompt,
  marks,
  answerInWords
}: {
  number: number
  prompt: string
  marks: number
  /** e.g. "(Answer in 150 words)"; caller derives the limit from real data. */
  answerInWords?: string
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-start gap-2 py-4 text-[1.0625rem] leading-relaxed">
      <span className="shrink-0 font-bold">Q.{number}</span>
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">
        {prompt}
        {answerInWords && <span className="whitespace-nowrap"> {answerInWords}</span>}
      </p>
      <span aria-label={`${marks} marks`} className="shrink-0 pl-2 font-bold tabular-nums">
        {marks}
      </span>
    </div>
  )
}

import type { ReactNode } from 'react'

type Props = { title: string; body: string; action: ReactNode; lang?: string }

export function EmptyState({ title, body, action, lang }: Props): React.JSX.Element {
  return (
    <div
      data-testid="empty-state"
      className="flex flex-col items-start gap-3 rounded-card border border-dashed bg-surface border-line p-8"
    >
      <h2 lang={lang} className="text-xl font-semibold">
        {title}
      </h2>
      <p lang={lang} className="max-w-prose text-muted">
        {body}
      </p>
      {action}
    </div>
  )
}

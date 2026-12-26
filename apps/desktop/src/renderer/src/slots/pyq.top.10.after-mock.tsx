import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { SECOND_LOOK_EN as T } from '../i18n/screens/second-look'
import { SecondLookQuestions } from '../pyq/second-look-questions'

type AfterMock = components['schemas']['AfterMockOut']

/** The topics of today's or yesterday's mock, without its score. */
export default function AfterMockPanel(): React.JSX.Element | null {
  const { requestReader } = useGate()
  const [mock, setMock] = useState<AfterMock | null>(null)
  useEffect(() => {
    let alive = true
    api<AfterMock | null>('GET', '/pyq/second-look/after-mock')
      .then((found) => alive && setMock(found))
      .catch(() => undefined) // the panel is only an offer
    return () => {
      alive = false
    }
  }, [])

  if (!mock) return null
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">{T.mockTitle.replace('{title}', mock.title)}</h2>
      <p className="text-sm text-muted">{T.mockIntro}</p>
      {mock.topics.map(({ node_id, title, questions, place }) => (
        <section key={node_id ?? 'none'} className="flex flex-col gap-2">
          <h3 className="font-semibold">{title ?? T.noTopic}</h3>
          {place && (
            <Button
              className="self-start"
              onClick={() => requestReader({ documentId: place.document_id, page: place.page })}
            >
              {T.openBook.replace('{book}', place.title).replace('{page}', String(place.page))}
            </Button>
          )}
          <SecondLookQuestions questions={questions} />
        </section>
      ))}
    </Card>
  )
}

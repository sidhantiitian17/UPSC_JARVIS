import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { SECOND_LOOK_EN as T } from '../i18n/screens/second-look'
import { SecondLookQuestions } from '../pyq/second-look-questions'

type SureMistake = components['schemas']['SureMistakeOut']

/** Questions answered wrong while sure, from an earlier day. */
export default function SureMistakesPanel(): React.JSX.Element | null {
  const [questions, setQuestions] = useState<SureMistake[]>([])
  useEffect(() => {
    let alive = true
    api<SureMistake[]>('GET', '/pyq/second-look/sure-mistakes')
      .then((found) => alive && setQuestions(found))
      .catch(() => undefined) // the panel is only an offer
    return () => {
      alive = false
    }
  }, [])

  if (!questions.length) return null
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{T.sureTitle}</h2>
      <p className="text-sm text-muted">{T.sureIntro}</p>
      <SecondLookQuestions questions={questions} />
    </Card>
  )
}

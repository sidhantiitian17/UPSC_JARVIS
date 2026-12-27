import { useLocale } from '../i18n/locale-context'
import { MAINS_MESSAGES, type MainsMessageKey } from '../i18n/screens/mains'
import { screenText } from '../i18n/screens/types'
import { EthicsCasePanel } from '../mains/ethics-case-panel'
import { DiagramTrainer } from '../mains/diagram-trainer'
import { MainsArchivePanel } from '../mains/mains-archive-panel'
import { PracticePanel } from '../mains/practice-panel'
import { FullPaperPanel } from '../mains/full-paper-panel'
import { PaperFormatPanel } from '../mains/paper-format-panel'
import { RubricEditor } from '../mains/rubric-editor'
import { OpinionBank } from '../opinions/opinion-bank'

export function MainsScreen(): React.JSX.Element {
  const { locale } = useLocale()
  const m = (key: MainsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_MESSAGES, locale, key, vars)
  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">{m('heading')}</h1>
        <p className="mt-1 text-muted">{m('intro')}</p>
      </header>
      <MainsArchivePanel />
      <PracticePanel />
      <FullPaperPanel />
      <PaperFormatPanel />
      <DiagramTrainer />
      <EthicsCasePanel />
      <RubricEditor />
      <OpinionBank />
    </section>
  )
}

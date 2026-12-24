import { DiagramTrainer } from '../mains/diagram-trainer'
import { PracticePanel } from '../mains/practice-panel'
import { FullPaperPanel } from '../mains/full-paper-panel'
import { RubricEditor } from '../mains/rubric-editor'

export function MainsScreen(): React.JSX.Element {
  return (
    <section className="flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Mains Studio</h1>
        <p className="mt-1 text-muted">
          Practice writing and review your answer with a local rubric.
        </p>
      </header>
      <PracticePanel />
      <FullPaperPanel />
      <DiagramTrainer />
      <RubricEditor />
    </section>
  )
}

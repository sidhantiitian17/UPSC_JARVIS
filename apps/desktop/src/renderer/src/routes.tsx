import { Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { SCREENS } from '@jarvis/shared'
import { Shell } from './Shell'
import { NotFound } from './screens/not-found'
import { ScreenView } from './screens/screen-view'
import { CurrentAffairsScreen } from './screens/current-affairs-screen'
import { LibraryScreen } from './screens/library-screen'
import { InterviewScreen } from './screens/interview-screen'
import { ModsScreen } from './screens/mods-screen'
import { ModSlot } from './mods/mod-frame'
import { MainsScreen } from './screens/mains-screen'
import { InsightsScreen } from './screens/insights-screen'
import { PyqScreen } from './screens/pyq-screen'
import { SettingsScreen } from './screens/settings-screen'
import { TodayScreen } from './screens/today-screen'
import { SyllabusHeadlinesScreen } from './screens/syllabus-headlines-screen'
import { SyllabusScreen } from './screens/syllabus-screen'

const SCREEN_ELEMENT: Partial<Record<(typeof SCREENS)[number], React.JSX.Element>> = {
  today: (
    <>
      <TodayScreen />
      <ModSlot slot="dashboard" />
    </>
  ),
  mods: <ModsScreen />,
  insights: <InsightsScreen />,
  ca: <CurrentAffairsScreen />,
  pyq: <PyqScreen />,
  mains: <MainsScreen />,
  interview: <InterviewScreen />,
  study: <LibraryScreen />,
  settings: <SettingsScreen />,
  syllabus: <SyllabusScreen />
}

function OriginalPyq(): React.JSX.Element {
  const { questionId } = useParams()
  const [search] = useSearchParams()
  const revision = search.get('revision') ?? undefined
  const navigate = useNavigate()
  return (
    <PyqScreen
      key={`${questionId ?? ''}:${revision ?? ''}`}
      originalQuestionId={questionId}
      originalRevision={revision}
      onBackFromOriginal={() => navigate('/pyq')}
    />
  )
}

function TopicHeadlines(): React.JSX.Element {
  const { nodeId = '' } = useParams()
  return <SyllabusHeadlinesScreen key={nodeId} nodeId={nodeId} />
}

export function AppRoutes(): React.JSX.Element {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/today" replace />} />
        {SCREENS.map((id) => (
          <Route key={id} path={id} element={SCREEN_ELEMENT[id] ?? <ScreenView id={id} />} />
        ))}
        <Route path="pyq/question/:questionId" element={<OriginalPyq />} />
        <Route path="ca/topic/:nodeId" element={<TopicHeadlines />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}

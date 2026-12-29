import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams
} from 'react-router-dom'
import { SCREENS, type PlayerSource } from '@jarvis/shared'
import { Shell } from './Shell'
import { ScreenSlots } from './screen-slots'
import { ErrorBoundary } from './components/error-boundary'
import { buildSlots, type SlotLoader } from './slot-files'
import { NotFound } from './screens/not-found'
import { ScreenView } from './screens/screen-view'
import { CurrentAffairsScreen } from './screens/current-affairs-screen'
import { LibraryScreen } from './screens/library-screen'
import { BrowserScreen } from './screens/browser-screen'
import { InterviewScreen } from './screens/interview-screen'
import { ModsScreen } from './screens/mods-screen'
import { ModSlot } from './mods/mod-frame'
import { MainsScreen } from './screens/mains-screen'
import { InsightsScreen } from './screens/insights-screen'
import { PyqScreen } from './screens/pyq-screen'
import { SettingsScreen } from './screens/settings-screen'
import { AgentScreen } from './agent/agent-screen'
import { TodayScreen } from './screens/today-screen'
import { SyllabusHeadlinesScreen } from './screens/syllabus-headlines-screen'
import { SyllabusScreen } from './screens/syllabus-screen'

/** The agent opens a lecture on its own tab, where the lecture desk can approve it. */
function Browser(): React.JSX.Element {
  const start = (useLocation().state as { player?: PlayerSource } | null)?.player
  return <BrowserScreen key={start ?? 'web'} start={start} />
}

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
  browser: <Browser />,
  interview: <InterviewScreen />,
  study: <LibraryScreen />,
  agent: <AgentScreen />,
  settings: <SettingsScreen />,
  syllabus: <SyllabusScreen />
}

// New features drop a panel into slots/ (see slots/README.md) instead of editing a screen.
const SLOTS = buildSlots(
  import.meta.glob(['./slots/*.tsx', '!./slots/*.test.tsx']) as Record<string, SlotLoader>
)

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
          <Route
            key={id}
            path={id}
            element={
              <ScreenSlots slots={SLOTS} screen={id}>
                <ErrorBoundary scope="screen" name={id} resetKey={id}>
                  {SCREEN_ELEMENT[id] ?? <ScreenView id={id} />}
                </ErrorBoundary>
              </ScreenSlots>
            }
          />
        ))}
        <Route
          path="pyq/question/:questionId"
          element={
            <ErrorBoundary scope="screen" name="pyq-question">
              <OriginalPyq />
            </ErrorBoundary>
          }
        />
        <Route
          path="ca/topic/:nodeId"
          element={
            <ErrorBoundary scope="screen" name="ca-topic">
              <TopicHeadlines />
            </ErrorBoundary>
          }
        />
        <Route
          path="*"
          element={
            <ErrorBoundary scope="screen" name="not-found">
              <NotFound />
            </ErrorBoundary>
          }
        />
      </Route>
    </Routes>
  )
}

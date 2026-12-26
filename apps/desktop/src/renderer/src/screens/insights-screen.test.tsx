import { LocaleProvider } from '../i18n/locale-context'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InsightsScreen } from './insights-screen'

const day = (i: number, c: number, v: number): object => ({
  date: `2026-11-0${i}`,
  claimed_hours: c,
  verified_hours: v
})
const TRUTH = {
  weekly: {
    days: [
      day(1, 2, 1),
      day(2, 0, 0),
      day(3, 3, 0),
      day(4, 1, 1),
      day(5, 0, 0),
      day(6, 2, 2),
      day(7, 1, 0)
    ],
    claimed_hours: 9,
    verified_hours: 4,
    verified_share: 44
  },
  retained: {
    days: [
      { date: '2026-11-01', verified_minutes: 60, retained_minutes: 54 },
      { date: '2026-11-02', verified_minutes: 0, retained_minutes: 0 },
      { date: '2026-11-03', verified_minutes: 0, retained_minutes: 0 },
      { date: '2026-11-04', verified_minutes: 60, retained_minutes: 48 },
      { date: '2026-11-05', verified_minutes: 0, retained_minutes: 0 },
      { date: '2026-11-06', verified_minutes: 120, retained_minutes: 96 },
      { date: '2026-11-07', verified_minutes: 0, retained_minutes: 0 }
    ],
    verified_minutes: 240,
    retained_minutes: 198,
    retention_share_pct: 83,
    avg_daily_retained_minutes: 42
  },
  calibration: [
    { tag: 'G', answers: 10, accuracy: 90, enough_data: true, expected: '90%+' },
    { tag: 'A', answers: 10, accuracy: 30, enough_data: true, expected: '60-70%' },
    { tag: 'R', answers: 2, accuracy: 50, enough_data: false, expected: '10-30%' }
  ],
  forecast: {
    exam_date: '2028-05-28',
    assumed_exam_date: true,
    days_left: 570,
    avg_daily_verified_minutes: 60,
    projected_verified_hours: 570
  },
  forgetting_risk: {
    total_cards: 12,
    due_now: 3,
    below_target: 2,
    target_retention_pct: 90,
    at_risk_nodes: [
      {
        node_id: 'gs2.polity',
        title: 'Constitution and Polity',
        cards: 5,
        due_now: 2,
        below_target: 2,
        mean_retrievability_pct: 74
      }
    ]
  },
  report: [
    'In the last 7 days you verified 4 h of the 9 h you claimed (44%).',
    'Another kind sentence.'
  ]
}

type Res = { status: number; body: unknown }
const FOCUS_OFF = {
  enabled: false,
  doomscroll_enabled: false,
  days: [],
  totals: {
    study_minutes: 0,
    neutral_minutes: 0,
    distraction_minutes: 0,
    session_distraction_minutes: 0,
    planned_distraction_minutes: 0
  },
  top_distraction_apps: []
}
let pyqTrends: object = {
  years: [],
  subjects: [],
  tagged_questions: 0,
  questions_with_text: 0,
  tagged_pct: null
}
const EMPTY_DRIFT_EVIDENCE = {
  roster_available: true,
  local_rows: 0,
  readable_rows: 0,
  duplicate_locator_rows: 0,
  eligible_questions: 0,
  tagged_questions: 0,
  missing_tags: 0,
  tagged_years: 0,
  checked_sessions: 0,
  mapped_sessions: 0,
  unmapped_sessions: 0,
  invalid_checked_sessions: 0,
  checked_minutes: 0,
  mapped_minutes: 0,
  unmapped_minutes: 0
}
let pyqDrift: object = {
  enough_data: false,
  message: 'Not enough data yet.',
  alerts: [],
  rows: [],
  evidence: EMPTY_DRIFT_EVIDENCE
}
function setup(res: Res, focus: object = FOCUS_OFF): void {
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api: vi.fn(async (req: { path: string }) => {
      if (req.path === '/review/weekly')
        return {
          status: 200,
          body: {
            as_of: '',
            days: [],
            logged_updates: 0,
            distinct_cards: 0,
            non_again_ratings: 0,
            again_or_lapse: 0,
            queue: { due_now: 0, overdue: 0, remaining_today: 0, by_source: [] }
          }
        }
      if (req.path === '/insights/week') return new Promise(() => undefined)
      if (req.path.startsWith('/focus/summary')) return { status: 200, body: focus }
      if (req.path === '/pyq/trends') return { status: 200, body: pyqTrends }
      if (req.path === '/pyq/drift') return { status: 200, body: pyqDrift }
      return res
    }),
    status: async () => ({ ready: true })
  }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Insights (Truth Dashboard)', () => {
  it('shows claimed next to verified hours with the share', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /claimed versus verified/i })
    expect(within(card).getByText(/9 h claimed/i)).toBeInTheDocument()
    expect(within(card).getByText(/4 h verified/i)).toBeInTheDocument()
    expect(within(card).getByText(/44% verified/i)).toBeInTheDocument()
    expect(within(card).getAllByTestId('day-row')).toHaveLength(7)
  })

  it('shows calibration per tag with accuracy, expected band and data warnings', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const table = await screen.findByRole('table', { name: /calibration/i })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4)
    expect(within(rows[1]).getByText('G')).toBeInTheDocument()
    expect(within(rows[1]).getByText('90%')).toBeInTheDocument()
    expect(within(rows[2]).getByText(/60-70%/)).toBeInTheDocument()
    expect(within(rows[3]).getByText(/not enough data/i)).toBeInTheDocument()
  })

  it('shows the forecast and says when the exam date is assumed', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    expect(await screen.findByText(/570 days left/i)).toBeInTheDocument()
    expect(screen.getByText(/60 verified min per day/i)).toBeInTheDocument()
    expect(screen.getByText(/assumed exam date/i)).toBeInTheDocument()
  })

  it('lists the weekly honesty report and never shows predicted marks', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    expect(await screen.findByText(/verified 4 h of the 9 h you claimed/i)).toBeInTheDocument()
    expect(screen.getByText('Another kind sentence.')).toBeInTheDocument()
    expect(document.body.textContent?.toLowerCase()).not.toContain('predicted')
  })

  it('shows a friendly error when the data cannot load', async () => {
    setup({ status: 500, body: null })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
  })

  it('shows minutes per category during focus blocks when Focus Guard is on', async () => {
    setup(
      { status: 200, body: TRUTH },
      {
        enabled: true,
        doomscroll_enabled: true,
        days: [
          {
            date: '2026-11-04',
            study_minutes: 0,
            neutral_minutes: 0,
            distraction_minutes: 10,
            session_distraction_minutes: 4,
            planned_distraction_minutes: 6
          },
          {
            date: '2026-11-05',
            study_minutes: 310.5,
            neutral_minutes: 40,
            distraction_minutes: 15.5,
            session_distraction_minutes: 15.5,
            planned_distraction_minutes: 0
          }
        ],
        totals: {
          study_minutes: 310.5,
          neutral_minutes: 40,
          distraction_minutes: 25.5,
          session_distraction_minutes: 19.5,
          planned_distraction_minutes: 6
        },
        top_distraction_apps: [{ app: 'Steam', minutes: 20 }]
      }
    )
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /focus and doomscroll trend/i })
    expect(within(card).getByText(/310.5 min study/i)).toBeInTheDocument()
    expect(within(card).getByText(/25.5 min distraction/i)).toBeInTheDocument()
    expect(within(card).getByText(/Steam/)).toBeInTheDocument()
    expect(within(card).getByText(/6 min in the planned window/i)).toBeInTheDocument()
    expect(within(card).getByText(/10 min distraction · 6 planned/i)).toBeInTheDocument()
  })

  it('says Focus Guard is off and where to turn it on', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    expect(await screen.findByText(/focus guard is off/i)).toBeInTheDocument()
  })

  it('shows the PYQ weightage per subject next to your verified time, and drift alerts kindly', async () => {
    pyqTrends = {
      years: [2022, 2023],
      subjects: [
        {
          id: 'gs2.polity',
          title: 'Constitution and Polity',
          counts_by_year: { '2022': 3, '2023': 1 },
          total: 4,
          share_pct: 80
        },
        {
          id: 'gs3.economy',
          title: 'Indian Economy',
          counts_by_year: { '2023': 1 },
          total: 1,
          share_pct: 20
        }
      ],
      tagged_questions: 5,
      questions_with_text: 10,
      tagged_pct: 50
    }
    pyqDrift = {
      enough_data: true,
      message: 'Compared over the last 4 weeks.',
      evidence: {
        ...EMPTY_DRIFT_EVIDENCE,
        local_rows: 40,
        readable_rows: 36,
        eligible_questions: 32,
        tagged_questions: 30,
        missing_tags: 2,
        tagged_years: 3,
        checked_sessions: 4,
        mapped_sessions: 3,
        unmapped_sessions: 1,
        checked_minutes: 350,
        mapped_minutes: 300,
        unmapped_minutes: 50,
        duplicate_locator_rows: 2
      },
      alerts: [
        {
          subject_id: 'gs2.polity',
          kind: 'under_served',
          weight_share_pct: 80,
          time_share_pct: 10,
          text: 'Constitution and Polity makes up 80% of tagged PYQs but only 10% of your verified time. Try giving one of your next focus blocks to it.'
        }
      ],
      rows: [
        {
          subject_id: 'gs2.polity',
          title: 'Constitution and Polity',
          weight_share_pct: 80,
          time_share_pct: 10,
          verified_minutes: 30
        },
        {
          subject_id: 'gs3.economy',
          title: 'Indian Economy',
          weight_share_pct: 20,
          time_share_pct: 90,
          verified_minutes: 270
        }
      ]
    }
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /pyq weightage versus your time/i })
    expect(
      within(card).getByText(/30 of 32 eligible owner-keyed questions tagged across 3 years/i)
    ).toBeInTheDocument()
    expect(within(card).getByText(/300 mapped of 350 checked minutes/i)).toBeInTheDocument()
    expect(within(card).getByText(/50 minutes unmapped/i)).toBeInTheDocument()
    expect(within(card).getByText(/semantic validity is not rechecked/i)).toBeInTheDocument()
    expect(
      within(card).getByText(/local Prelims GS-I sample, not official weightage/i)
    ).toBeInTheDocument()
    const table = within(card).getByRole('table', { name: /weightage and time/i })
    const rows = within(table).getAllByRole('row')
    expect(within(rows[1]).getByText('Constitution and Polity')).toBeInTheDocument()
    expect(within(rows[1]).getByText('80%')).toBeInTheDocument()
    expect(within(rows[1]).getByText('10%')).toBeInTheDocument()
    expect(within(card).getByRole('alert')).toHaveTextContent(
      /try giving one of your next focus blocks/i
    )
    expect(document.body.textContent?.toLowerCase()).not.toContain('predicted')
  })

  it('includes the tag inventory and the revision queue cards', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    expect(await screen.findByRole('region', { name: 'PYQ tags by year' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Revision queue' })).toBeInTheDocument()
  })

  it('says why there is no drift alert when data is thin', async () => {
    pyqTrends = {
      years: [],
      subjects: [],
      tagged_questions: 0,
      questions_with_text: 0,
      tagged_pct: null
    }
    pyqDrift = {
      enough_data: false,
      message: 'Not enough data yet. Tag at least 30 PYQs.',
      evidence: { ...EMPTY_DRIFT_EVIDENCE, roster_available: false },
      alerts: [],
      rows: []
    }
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /pyq weightage versus your time/i })
    expect(within(card).getByText(/not enough data yet/i)).toBeInTheDocument()
    expect(within(card).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(card).getByText(/current syllabus authority unavailable/i)).toBeInTheDocument()
  })

  it('shows Verified Retained Minutes with 7-day share and 28-day average', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /verified retained minutes/i })
    expect(within(card).getByText(/198 retained min/i)).toBeInTheDocument()
    expect(within(card).getByText(/240 verified min/i)).toBeInTheDocument()
    expect(within(card).getByText(/83% retention/i)).toBeInTheDocument()
    expect(within(card).getByText(/42 retained min per day/i)).toBeInTheDocument()
    expect(within(card).getAllByTestId('retained-day-row')).toHaveLength(7)
  })

  it('shows forgetting risk overview with at-risk syllabus topics', async () => {
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /forgetting risk overview/i })
    expect(within(card).getByText(/2 below 90% target/i)).toBeInTheDocument()
    expect(within(card).getByText(/3 due now/i)).toBeInTheDocument()
    expect(within(card).getByText(/12 active cards/i)).toBeInTheDocument()
    expect(within(card).getByText('Constitution and Polity')).toBeInTheDocument()
    expect(within(card).getByText('74%')).toBeInTheDocument()
  })

  it('switches drift levels and shows the Mains marks-weighted section', async () => {
    const levelEvidence = {
      tagged_questions: 32,
      eligible_questions: 32,
      tagged_years: 3,
      checked_sessions: 1,
      mapped_sessions: 1,
      unmapped_sessions: 0,
      checked_minutes: 200,
      mapped_minutes: 200,
      unmapped_minutes: 0
    }
    pyqDrift = {
      enough_data: true,
      message: 'Compared over the last 4 weeks.',
      evidence: {
        ...EMPTY_DRIFT_EVIDENCE,
        tagged_questions: 32,
        eligible_questions: 32,
        tagged_years: 3,
        mapped_minutes: 200,
        checked_minutes: 200
      },
      alerts: [],
      rows: [
        {
          subject_id: 'pol',
          title: 'Polity',
          weight_share_pct: 75,
          time_share_pct: 0,
          verified_minutes: 0
        }
      ],
      levels: [
        {
          level: 'subject',
          enough_data: true,
          message: 'Subject level compared.',
          omitted_rows: 0,
          evidence: levelEvidence,
          alerts: [],
          rows: [
            {
              node_id: 'pol',
              title: 'Polity',
              subject_title: null,
              weight_share_pct: 75,
              time_share_pct: 0,
              verified_minutes: 0
            }
          ]
        },
        {
          level: 'topic',
          enough_data: true,
          message: 'Topic level compared.',
          omitted_rows: 2,
          evidence: levelEvidence,
          alerts: [
            {
              node_id: 'pol-fed',
              title: 'Federalism',
              kind: 'under_served',
              weight_share_pct: 75,
              time_share_pct: 0,
              text: 'Federalism: 75% of the tagged local topic sample. Consider reviewing your next focus block.'
            }
          ],
          rows: [
            {
              node_id: 'pol-fed',
              title: 'Federalism',
              subject_title: 'Polity',
              weight_share_pct: 75,
              time_share_pct: 0,
              verified_minutes: 0
            }
          ]
        },
        {
          level: 'microtheme',
          enough_data: false,
          message: 'Not enough data yet at micro-theme level.',
          omitted_rows: 0,
          evidence: { ...levelEvidence, mapped_minutes: 0, unmapped_minutes: 200 },
          alerts: [],
          rows: []
        }
      ],
      mains: {
        enough_data: true,
        message: 'Historical local Mains sample, weighted by tagged marks.',
        evidence: {
          local_rows: 32,
          readable_rows: 32,
          duplicate_locator_rows: 0,
          eligible_questions: 32,
          tagged_questions: 31,
          missing_tags: 1,
          tagged_years: 3,
          questions_without_marks: 1,
          total_marks: 350,
          checked_sessions: 1,
          mapped_sessions: 1,
          unmapped_sessions: 0,
          checked_minutes: 200,
          mapped_minutes: 200,
          unmapped_minutes: 0
        },
        alerts: [
          {
            node_id: 'pol',
            title: 'Polity',
            kind: 'under_served',
            weight_share_pct: 66,
            time_share_pct: 0,
            text: 'Polity: 66% of tagged local Mains marks. Consider reviewing your next focus block.'
          }
        ],
        rows: [
          {
            node_id: 'pol',
            title: 'Polity',
            marks: 230,
            marks_share_pct: 66,
            time_share_pct: 0,
            verified_minutes: 0
          }
        ]
      }
    }
    setup({ status: 200, body: TRUTH })
    render(
      <MemoryRouter>
        <InsightsScreen />
      </MemoryRouter>
    )
    const card = await screen.findByRole('region', { name: /pyq weightage versus your time/i })
    fireEvent.click(within(card).getByRole('button', { name: 'Topic' }))
    expect(within(card).getByText(/topic level compared/i)).toBeInTheDocument()
    expect(within(card).getByText('Federalism (Polity)')).toBeInTheDocument()
    expect(within(card).getByText(/2 more rows not shown/i)).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Micro-theme' }))
    expect(within(card).getByText(/not enough data yet at micro-theme level/i)).toBeInTheDocument()
    const mains = within(card).getByRole('region', { name: /mains marks-weighted/i })
    expect(within(mains).getByText(/350 tagged marks/i)).toBeInTheDocument()
    expect(within(mains).getByText('66%')).toBeInTheDocument()
    expect(within(mains).getByRole('alert')).toHaveTextContent(/tagged local Mains marks/i)
    expect(document.body.textContent?.toLowerCase()).not.toContain('predicted')
  })
})

it('switches Insights chrome without changing observed hours, source text or making further reads', async () => {
  setup({ status: 200, body: TRUTH })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <InsightsScreen />
      </LocaleProvider>
    </MemoryRouter>
  )
  const { rerender } = render(view('en'))
  const card = await screen.findByRole('region', { name: 'Claimed versus verified' })
  expect(within(card).getByText(/9 h claimed/)).toBeVisible()
  const before = vi.mocked(window.jarvis.api).mock.calls.length
  rerender(view('hi'))
  const hindi = screen.getByRole('region', { name: 'दर्ज और सत्यापित समय' })
  expect(within(hindi).getByText(/9 घंटे दर्ज/)).toBeVisible()
  expect(within(hindi).getByText(/4 घंटे सत्यापित/)).toBeVisible()
  expect(screen.getByText('Another kind sentence.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'विलंबित रिकॉल लोड करें' })).toBeVisible()
  rerender(view('en'))
  expect(screen.getByRole('region', { name: 'Claimed versus verified' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Load delayed retrieval' })).toBeVisible()
  expect(vi.mocked(window.jarvis.api).mock.calls.length).toBe(before)
})

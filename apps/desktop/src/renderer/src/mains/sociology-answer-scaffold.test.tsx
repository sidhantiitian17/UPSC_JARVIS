import { fireEvent, render, screen } from '@testing-library/react'
import { LocaleProvider } from '../i18n/locale-context'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  appendSociologyDraft,
  composeSociologyNotes,
  scaffoldGuidance
} from './sociology-scaffold-guide'
import { SociologyAnswerScaffold } from './sociology-answer-scaffold'
import { DraftAnswer, type Attempt } from './attempt-forms'

describe('Sociology answer scaffold', () => {
  it('uses directive and paper-specific writing prompts without asserting any sociological facts', () => {
    const compare = scaffoldGuidance('Compare', 'I')
    expect(compare.argument).toMatch(/same dimensions/i)
    expect(compare.context).toMatch(/only if relevant/i)
    const evaluate = scaffoldGuidance('Evaluate', 'II')
    expect(evaluate.counterpoint).toMatch(/criteria/i)
    expect(evaluate.context).toMatch(/Indian context/i)
    expect(
      composeSociologyNotes({
        concept: '',
        argument: '',
        counterpoint: '',
        context: '',
        conclusion: ''
      })
    ).toBe('')
    const text = composeSociologyNotes({
      concept: 'My concept',
      argument: 'My argument',
      counterpoint: '',
      context: '',
      conclusion: 'My conclusion'
    })
    expect(text).toBe(
      'Concept\nMy concept\n\nTheorist or argument\nMy argument\n\nConclusion\nMy conclusion'
    )
    expect(appendSociologyDraft('Existing answer', text)).toBe(`Existing answer\n\n${text}`)
    expect(appendSociologyDraft('x'.repeat(16000), text)).toBe('x'.repeat(16000))
  })

  it('requires explicit directive and current preview consent; only inserts owner notes', async () => {
    const append = vi.fn()
    render(
      <SociologyAnswerScaffold
        prompt="Compare two approaches."
        disabled={false}
        remaining={16000}
        onAppend={append}
      />
    )
    await userEvent.click(screen.getByText('Sociology I/II answer scaffold'))
    expect(screen.getByText(/Possible leading directive: Compare/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Sociology directive')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Concept'), { target: { value: 'Owner concept' } })
    expect(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' })).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText('Sociology directive'), 'Compare')
    await userEvent.selectOptions(screen.getByLabelText('Sociology paper'), 'II')
    expect(screen.getByText(/Indian context.*source/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: /append this preview/i }))
    fireEvent.change(screen.getByLabelText('Theorist or argument'), {
      target: { value: 'Owner argument' }
    })
    expect(screen.getByRole('checkbox', { name: /append this preview/i })).not.toBeChecked()
    expect(append).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('checkbox', { name: /append this preview/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' }))
    expect(append).toHaveBeenCalledExactlyOnceWith(
      'Concept\nOwner concept\n\nTheorist or argument\nOwner argument'
    )
    expect(screen.getByRole('checkbox', { name: /append this preview/i })).not.toBeChecked()
  })

  it('refuses insufficient capacity and busy drafts, no blank or automatic insertion', async () => {
    const append = vi.fn()
    const view = render(
      <SociologyAnswerScaffold
        prompt="Discuss and evaluate."
        disabled={false}
        remaining={3}
        onAppend={append}
      />
    )
    await userEvent.click(screen.getByText('Sociology I/II answer scaffold'))
    expect(screen.getByText(/choose the directive manually/i)).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Sociology directive'), 'Discuss')
    fireEvent.change(screen.getByLabelText('Concept'), { target: { value: 'Long owner concept' } })
    expect(screen.getByText(/does not fit/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' })).toBeDisabled()
    view.rerender(
      <SociologyAnswerScaffold
        prompt="Discuss and evaluate."
        disabled
        remaining={16000}
        onAppend={append}
      />
    )
    expect(screen.getByRole('checkbox', { name: /append this preview/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' })).toBeDisabled()
    expect(append).not.toHaveBeenCalled()
  })
})

it('appends in the actual unsaved timed answer, never saves until the owner chooses Save draft', async () => {
  const attempt = {
    id: 1,
    answer: 'Existing text',
    prompt: 'Discuss a local topic.',
    deadline_ms: Date.now() + 60000,
    marks: 10,
    target_words: 150
  } as Attempt
  const save = vi.fn()
  render(<DraftAnswer attempt={attempt} busy={false} onSave={save} onAutosave={vi.fn()} />)
  await userEvent.click(screen.getByText('Sociology I/II answer scaffold'))
  await userEvent.selectOptions(screen.getByLabelText('Sociology directive'), 'Discuss')
  fireEvent.change(screen.getByLabelText('Concept'), { target: { value: 'Owner definition' } })
  await userEvent.click(screen.getByRole('checkbox', { name: /append this preview/i }))
  await userEvent.click(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' }))
  expect(screen.getByLabelText('Your answer')).toHaveValue(
    'Existing text\n\nConcept\nOwner definition'
  )
  expect(save).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  expect(save).toHaveBeenCalledExactlyOnceWith('Existing text\n\nConcept\nOwner definition', false)
})

it.each([undefined, null, 42, { directive: 'Discuss' }])(
  'keeps manual Sociology selection available with unavailable prompt metadata (%j)',
  async (prompt) => {
    const append = vi.fn()
    render(
      <SociologyAnswerScaffold
        prompt={prompt}
        disabled={false}
        remaining={16000}
        onAppend={append}
      />
    )
    await userEvent.click(screen.getByText('Sociology I/II answer scaffold'))
    expect(screen.getByText(/choose the directive manually/i)).toBeInTheDocument()
    expect(screen.queryByText(/possible leading directive/i)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Sociology directive')).toHaveValue('')
    await userEvent.selectOptions(screen.getByLabelText('Sociology directive'), 'Discuss')
    fireEvent.change(screen.getByLabelText('Concept'), { target: { value: 'Owner concept' } })
    await userEvent.click(screen.getByRole('checkbox', { name: /append this preview/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' }))
    expect(append).toHaveBeenCalledExactlyOnceWith('Concept\nOwner concept')
  }
)

it('loads titles-only thinker templates with a practice-rubric snapshot and heads owner notes', async () => {
  const api = vi.fn().mockResolvedValue({
    status: 200,
    body: {
      templates: [
        {
          node_id: 'soc1.s4.f',
          paper: 'I',
          title: 'Mead - Self and identity.',
          source: 'owner-syllabus',
          reviewed: false,
          sections: ['Concept: define the terms you need, in your own words.']
        }
      ],
      rubric_snapshot: {
        label: 'Practice rubric snapshot',
        revision: 3,
        late_penalty_pct: 0,
        criteria: [
          {
            id: 'evidence',
            title: 'Evidence and accuracy',
            guide: 'Support claims.',
            weight: 20,
            self_check: 'Can every thinker attribution be supported from your own source notes?'
          }
        ]
      },
      note: 'Titles only from the owner-supplied syllabus; unreviewed. Write the content from your own sources.'
    }
  })
  vi.stubGlobal('jarvis', { api })
  const append = vi.fn()
  render(
    <SociologyAnswerScaffold
      prompt="Discuss identity."
      disabled={false}
      remaining={16000}
      onAppend={append}
    />
  )
  await userEvent.click(screen.getByText('Sociology I/II answer scaffold'))
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(
    screen.getByRole('button', { name: 'Load thinker templates and rubric snapshot' })
  )
  expect(api).toHaveBeenCalledWith({
    method: 'GET',
    path: '/mains/sociology/templates?paper=I',
    body: undefined
  })
  expect(await screen.findByText(/Practice rubric snapshot · revision 3/)).toBeInTheDocument()
  expect(screen.getByText(/Evidence and accuracy · 20/)).toBeInTheDocument()
  expect(screen.getByText(/unreviewed/i)).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText('Sociology directive'), 'Discuss')
  await userEvent.selectOptions(screen.getByLabelText('Thinker template (title only)'), 'soc1.s4.f')
  fireEvent.change(screen.getByLabelText('Concept'), { target: { value: 'Owner definition' } })
  await userEvent.click(screen.getByRole('checkbox', { name: /append this preview/i }))
  await userEvent.click(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' }))
  expect(append).toHaveBeenCalledExactlyOnceWith(
    'Mead - Self and identity.\n\nConcept\nOwner definition'
  )
  vi.unstubAllGlobals()
})

it('switches the scaffold chrome EN–HI–EN without changing or appending the exact owner preview', async () => {
  const append = vi.fn()
  const api = vi.fn()
  vi.stubGlobal('jarvis', { api })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <SociologyAnswerScaffold
        prompt="Compare two approaches."
        remaining={16000}
        disabled={false}
        onAppend={append}
      />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await userEvent.click(screen.getByText('Sociology I/II answer scaffold'))
  await userEvent.selectOptions(screen.getByLabelText('Sociology directive'), 'Compare')
  fireEvent.change(screen.getByLabelText('Concept'), { target: { value: 'Private own words' } })
  const preview = 'Concept\nPrivate own words'
  expect(screen.getByLabelText('Owner notes preview').textContent).toBe(preview)
  rerender(view('hi'))
  expect(screen.getByText('Sociology I/II उत्तर की रूपरेखा')).toBeInTheDocument()
  expect(screen.getByLabelText('निर्देश शब्द')).toHaveValue('Compare')
  expect(screen.getByLabelText('अवधारणा')).toHaveValue('Private own words')
  expect(screen.getByLabelText('अपने नोट्स का पूर्वावलोकन').textContent).toBe(preview)
  expect(append).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
  rerender(view('en'))
  expect(screen.getByLabelText('Owner notes preview').textContent).toBe(preview)
  expect(screen.getByRole('button', { name: 'Append scaffold to unsaved answer' })).toBeDisabled()
  rerender(view('hi'))
  await userEvent.click(screen.getByRole('checkbox', { name: /इस पूर्वावलोकन को/ }))
  await userEvent.click(screen.getByRole('button', { name: 'रूपरेखा बिना सहेजे उत्तर में जोड़ें' }))
  expect(append).toHaveBeenCalledExactlyOnceWith(preview)
  expect(api).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

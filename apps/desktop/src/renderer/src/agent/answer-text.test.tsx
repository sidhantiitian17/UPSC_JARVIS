import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { AnswerText } from './answer-text'

const html = (text: string): string => render(<AnswerText text={text} />).container.innerHTML

it('sets headings, lists, tables, quotes and rules', () => {
  render(
    <AnswerText
      text={[
        '## Federalism',
        'It has **two** levels:',
        '- Union',
        '  1. Parliament',
        '  2. President',
        '- States',
        '',
        '3. third',
        '4. fourth',
        '',
        '> One nation',
        '',
        '| Article | About |',
        '|---|:--:|',
        '| 246 | **Lists** |',
        '| 356 |',
        '',
        '---',
        'End'
      ].join('\n')}
    />
  )
  // The page and the chat have their own headings, so an answer starts at the third level.
  expect(screen.getByRole('heading', { level: 3, name: 'Federalism' })).toBeInTheDocument()
  expect(screen.getByText('two').tagName).toBe('STRONG')
  const [outer, inner, later] = screen.getAllByRole('list')
  expect(within(outer).getAllByRole('listitem')).toHaveLength(4)
  expect(inner.tagName).toBe('OL')
  expect(later).toHaveAttribute('start', '3')
  expect(screen.getByText('One nation').closest('blockquote')).not.toBeNull()
  expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
    'Article',
    'About'
  ])
  expect(screen.getAllByRole('row')).toHaveLength(3)
  expect(screen.getByText('Lists').tagName).toBe('STRONG')
  expect(screen.getByRole('separator')).toBeInTheDocument()
})

it('keeps every cell of a table row that is wider than its heading', () => {
  render(
    <AnswerText
      text={[
        '| A | B |',
        '|---|---|',
        '| first | second | important caveat |',
        'Note: x | y is not a row'
      ].join('\n')}
    />
  )
  expect(screen.getByText('important caveat')).toBeInTheDocument()
  expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'first',
    'second',
    'important caveat'
  ])
  // The pipe-bearing line after the table is a paragraph, not another row.
  const note = screen.getByText('Note: x | y is not a row')
  expect(note.tagName).toBe('P')
  expect(screen.getAllByRole('row')).toHaveLength(2)
})

it('keeps line breaks in a paragraph and starts a new one after an empty line', () => {
  expect(html('one\ntwo\n\nthree').match(/<p/g)).toHaveLength(2)
})

it('shows code letter for letter and copies it', async () => {
  const user = userEvent.setup()
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  render(<AnswerText text={'Use `a*b*c`:\n```sql\nselect **x**\n\n  from y\n```\nafter'} />)
  expect(screen.getByText('a*b*c').tagName).toBe('CODE')
  expect(screen.getByText(/select \*\*x\*\*/).textContent).toBe('select **x**\n\n  from y')
  await user.click(screen.getByRole('button', { name: 'Copy code' }))
  expect(write).toHaveBeenCalledWith('select **x**\n\n  from y')
  expect(await screen.findByText('Copied')).toBeInTheDocument()
})

it('an unfinished code block still shows its text', () => {
  render(<AnswerText text={'```\nhalf'} />)
  expect(screen.getByText('half')).toBeInTheDocument()
})

it('never makes a link, a picture or a tag out of an answer', () => {
  const { container } = render(
    <AnswerText
      text={
        '[the paper](https://bad.example/?q=1) ![x](https://bad.example/p.png) <img src=x onerror=alert(1)> <b>hi</b>'
      }
    />
  )
  expect(container.querySelector('a, img, b')).toBeNull()
  // The address is in view, so a name cannot hide where it goes.
  expect(container).toHaveTextContent('the paper (https://bad.example/?q=1)')
  expect(container).toHaveTextContent('<b>hi</b>')
})

it.each([
  '2 * 3 * 4 = 24',
  'snake_case_name',
  'a ** b',
  '5*',
  '#hashtag',
  '1.5 marks',
  '- ',
  '|x|'
])('leaves “%s” as it is', (text) => {
  const { container } = render(<AnswerText text={text} />)
  expect(container.textContent?.trim()).toBe(text.trim())
  expect(container.querySelector('em, strong, table, h3')).toBeNull()
})

it('sets Hindi with emphasis', () => {
  render(<AnswerText text={'**अनुच्छेद 21** जीवन की *रक्षा* करता है।'} />)
  expect(screen.getByText('अनुच्छेद 21').tagName).toBe('STRONG')
  expect(screen.getByText('रक्षा').tagName).toBe('EM')
})

it('a very long line of marks does not hold up the window', () => {
  const start = performance.now()
  html(`${'*a '.repeat(8000)}\n${'['.repeat(8000)}\n${'`'.repeat(8001)}\n${'> '.repeat(4000)}`)
  expect(performance.now() - start).toBeLessThan(3000)
})

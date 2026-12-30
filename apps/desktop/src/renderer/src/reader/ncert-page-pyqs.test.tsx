import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { NcertPagePyqs } from './ncert-page-pyqs'

const chapterDoc = { id: 7, title: 'kegy211', path: '/ncert/class-11/kegy211.pdf' }

function Where(): React.JSX.Element {
  const location = useLocation()
  return <p>{`at ${location.pathname}${location.search}`}</p>
}

it('lists the PYQs tagged to the page being read, with page markers', async () => {
  const onOpenPage = vi.fn()
  render(
    <MemoryRouter>
      <NcertPagePyqs doc={chapterDoc} page={6} onOpenPage={onOpenPage} />
    </MemoryRouter>
  )
  expect(
    screen.getByText(/PYQs from this NCERT page \(3 on page 6, 6 in this chapter\)/)
  ).toBeVisible()
  expect(screen.getByText(/Machine draft — not owner-verified/)).toBeVisible()
  expect(screen.getByText('Prelims 2024 GS-I Q1')).toBeVisible()
  expect(screen.getByText(/paragraph 2 · line 29/)).toBeVisible()
  const marker = screen.getByRole('button', { name: /Open page 6 \(3 tagged PYQs\)/ })
  expect(marker).toHaveAttribute('aria-pressed', 'true')
  const other = screen
    .getAllByRole('button', { name: /Open page \d+ \(\d+ tagged PYQs\)/ })
    .find((button) => button !== marker)!
  await userEvent.click(other)
  expect(onOpenPage).toHaveBeenCalledTimes(1)
  expect(onOpenPage.mock.calls[0][0]).not.toBe(6)
})

it('says plainly when the page has no tagged PYQ and links each PYQ back to the Lab', async () => {
  const view = render(
    <MemoryRouter initialEntries={['/study']}>
      <Routes>
        <Route
          path="/study"
          element={<NcertPagePyqs doc={chapterDoc} page={6} onOpenPage={() => undefined} />}
        />
        <Route path="/pyq" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
  await userEvent.click(screen.getAllByRole('button', { name: 'Open in PYQ Lab' })[0])
  expect(await screen.findByText('at /pyq?labQuestion=PRE-2024-GS1-001')).toBeVisible()
  view.unmount()
  render(
    <MemoryRouter>
      <NcertPagePyqs doc={chapterDoc} page={999} onOpenPage={() => undefined} />
    </MemoryRouter>
  )
  expect(screen.getByText(/No PYQ is tagged to this page/)).toBeVisible()
})

it('lists a whole book by chapter reference without claiming an exact page', () => {
  render(
    <MemoryRouter>
      <NcertPagePyqs
        doc={{ id: 8, title: 'Fundamental of Physical Geography', path: '/books/kegy2.pdf' }}
        page={6}
        onOpenPage={() => undefined}
      />
    </MemoryRouter>
  )
  expect(screen.getByText(/PYQs tagged to this NCERT book/)).toBeVisible()
  expect(screen.getByText(/exact page markers need the chapter PDF/)).toBeVisible()
  expect(screen.getAllByText(/kegy211\.pdf PDF page 6/).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', { name: /Open page/ })).toBeNull()
})

it('renders nothing for a book the tags do not know', () => {
  const { container } = render(
    <MemoryRouter>
      <NcertPagePyqs
        doc={{ id: 9, title: 'Some novel', path: '/books/novel.pdf' }}
        page={1}
        onOpenPage={() => undefined}
      />
    </MemoryRouter>
  )
  expect(container).toBeEmptyDOMElement()
})

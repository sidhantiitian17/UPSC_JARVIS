import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AnnotationManager } from './annotation-manager'
import { LocaleProvider } from '../i18n/locale-context'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())

it('keeps inventory private and deletion version-bound through both language changes', async () => {
  const id = 'f'.repeat(32)
  let deleted = false
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'DELETE') {
      deleted = true
      return { deleted: true } as never
    }
    if (method === 'POST' && path.endsWith('/vault'))
      return { warning: 'Raw vault warning' } as never
    return (
      deleted
        ? []
        : [
            {
              id,
              version: 4,
              document_id: 7,
              chunk_id: 11,
              page: 5,
              ordinal: 1,
              note: 'Private raw content',
              quote: 'Hidden quote'
            }
          ]
    ) as never
  })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <AnnotationManager documentId={7} title="Raw book title" onBack={() => undefined} />
    </LocaleProvider>
  )
  const user = userEvent.setup()
  const rr = render(view('en'))
  await screen.findByText('Page 5 · paragraph 2')
  expect(screen.getByRole('button', { name: 'Delete selected annotation' })).toBeDisabled()
  await user.click(screen.getByLabelText('Confirm deletion of this annotation.'))
  const reads = vi.mocked(api).mock.calls.length
  rr.rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'सहेजे हुए हाइलाइट प्रबंधित करें' })).toHaveTextContent(
    'Raw book title'
  )
  expect(screen.getByText('पृष्ठ 5 · अनुच्छेद 2')).toBeVisible()
  expect(screen.getByLabelText('इस नोट को हटाने की पुष्टि करें।')).toBeChecked()
  expect(screen.queryByText('Private raw content')).not.toBeInTheDocument()
  expect(screen.queryByText('Hidden quote')).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByRole('button', { name: 'चुना हुआ नोट हटाएँ' }))
  await screen.findByText('इस सूची में कोई सहेजा हाइलाइट नहीं है।')
  await screen.findByText('Raw vault warning')
  expect(api).toHaveBeenCalledWith('DELETE', '/library/documents/7/chunks/11/annotation', {
    id,
    version: 4,
    confirmed: true
  })
  const completed = vi.mocked(api).mock.calls.length
  rr.rerender(view('en'))
  expect(screen.getByText('No saved highlights in this list.')).toBeVisible()
  expect(screen.getByText('Raw vault warning')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(completed)
  await waitFor(() =>
    expect(vi.mocked(api).mock.calls.filter(([m]) => m === 'DELETE')).toHaveLength(1)
  )
  expect(vi.mocked(api).mock.calls.some(([, path]) => path.endsWith('/file'))).toBe(false)
})

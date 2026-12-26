import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { FolderImportCard } from './folder-import-card'

const folder = '/books/Original Shelf'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('offers independent local OCR before a scan, and saves only an explicit owner choice', async () => {
  let enabled = false
  let revision = 'a'.repeat(32)
  const api = vi.fn(async (request: { path: string; method: string; body?: unknown }) => {
    if (request.path === '/library/ingest')
      return {
        status: 200,
        body: {
          folder,
          enabled: true,
          state: 'watching',
          current: null,
          waiting: 0,
          limited: false,
          checked_at: null,
          counts: {},
          files: []
        }
      }
    if (request.path === '/library/ingest/ocr') {
      if (request.method === 'PUT') {
        enabled = (request.body as { enabled: boolean }).enabled
        revision = 'b'.repeat(32)
      }
      return { status: 200, body: { enabled, languages: 'eng', revision } }
    }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { api })
  const noop = (): void => undefined
  const { rerender } = render(
    <LocaleProvider locale="en">
      <FolderImportCard onChanged={noop} />
    </LocaleProvider>
  )
  const label = 'Automatically read new scanned PDFs from this folder on this computer'
  const option = await screen.findByRole('checkbox', { name: label })
  expect(option).not.toBeChecked()
  expect(screen.getByText(folder)).toBeInTheDocument()
  expect(api.mock.calls.filter(([request]) => request.method === 'PUT')).toHaveLength(0)
  await act(async () => fireEvent.click(option))
  const puts = (): unknown[] =>
    api.mock.calls.filter(([request]) => request.method === 'PUT').map(([request]) => request)
  expect(puts()).toEqual([
    {
      method: 'PUT',
      path: '/library/ingest/ocr',
      body: { folder, revision: 'a'.repeat(32), enabled: true, languages: 'eng', confirmed: true }
    }
  ])
  expect(option).toBeChecked()
  rerender(
    <LocaleProvider locale="hi">
      <FolderImportCard onChanged={noop} />
    </LocaleProvider>
  )
  expect(
    screen.getByRole('checkbox', {
      name: 'इस फ़ोल्डर की नई स्कैन की गई PDF इसी कंप्यूटर पर अपने आप पढ़ें'
    })
  ).toBeChecked()
  expect(screen.getByText(folder)).toBeInTheDocument()
  expect(puts()).toHaveLength(1)
  rerender(
    <LocaleProvider locale="en">
      <FolderImportCard onChanged={noop} />
    </LocaleProvider>
  )
  await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: label })))
  expect(puts()).toHaveLength(2)
  expect(puts()[1]).toEqual({
    method: 'PUT',
    path: '/library/ingest/ocr',
    body: { folder, revision: 'b'.repeat(32), enabled: false, languages: 'eng', confirmed: true }
  })
})

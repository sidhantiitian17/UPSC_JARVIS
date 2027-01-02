import { render, screen, fireEvent } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PlatformStatus, ReportWrong } from './platform-status'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('opens only release pages and reports by identity', async () => {
  vi.mocked(api).mockResolvedValue({
    usage: [],
    reports: [],
    limits: { ollama: 5 },
    versions: {},
    today: {}
  })
  render(
    <>
      <PlatformStatus />
      <ReportWrong kind="card" target="7" />
    </>
  )
  // The app sets no daily AI limit; usage is shown for information only.
  expect(await screen.findByText(/no daily AI limit/)).toBeTruthy()
  const links = screen.getAllByRole('link')
  expect(links).toHaveLength(4)
  for (const link of links)
    expect(link.getAttribute('href')).toMatch(/^https:\/\/github.com\/[^/]+\/[^/]+\/releases$/)
  fireEvent.click(screen.getByText('Report wrong'))
  expect(await screen.findByText(/Reported/)).toBeTruthy()
  expect(api).toHaveBeenCalledWith('POST', '/platform/reports', { kind: 'card', target: '7' })
})

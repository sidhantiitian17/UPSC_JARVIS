import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LectureApi, LecturePage } from '@jarvis/shared'
import { api } from '../api/client'
import { LecturePanel } from './lecture-panel'

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  api: vi.fn()
}))

const PAGE: LecturePage = {
  id: 'abcdefghijk',
  channel: 'Study Channel',
  playlist: '',
  title: 'Synthetic lecture',
  description: '',
  unlocked: false,
  at: null,
  playing: false,
  transcript: ''
}

function installBrowser(): void {
  const lecture: LectureApi = {
    copy: async () => undefined,
    capture: async () => '',
    lecture: async () => PAGE,
    check: async () => 'Checked'
  }
  Object.defineProperty(window, 'jarvis', {
    configurable: true,
    value: { ext: { lecture } }
  })
}

afterEach(() => {
  vi.mocked(api).mockReset()
  Reflect.deleteProperty(window, 'jarvis')
})

describe('lecture desk sources', () => {
  it('recovers the allowed-source list after the sidecar was not ready yet', async () => {
    // First request hits the sidecar before it is ready (HTTP 503), then it answers normally.
    vi.mocked(api)
      .mockRejectedValueOnce(new Error('sidecar-not-ready'))
      .mockResolvedValue(['Some other channel'])
    installBrowser()

    render(<LecturePanel />)

    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Check relevance' })).toBeEnabled(),
      { timeout: 5000 }
    )
    expect(screen.queryByText('Sources unavailable')).not.toBeInTheDocument()
  })
})

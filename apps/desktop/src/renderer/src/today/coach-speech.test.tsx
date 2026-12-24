import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { CoachSpeech } from './coach-speech'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requires separate consent, never autoplays and releases its temporary media URL', async () => {
  const create = vi.fn(() => 'blob:synthetic')
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: create,
      revokeObjectURL: revoke
    })
  )
  vi.mocked(api).mockImplementation(async (_method, path) => {
    if (path === '/speech/setup')
      return {
        base_url: 'https://speech.example.test/v1',
        model: 'speech-model',
        voice: 'voice',
        revision: 'rev',
        secret_name: 'speech_key',
        key_set: true
      } as never
    if (path === '/speech/synthesize')
      return { content_type: 'audio/mpeg', base64: 'SUQzbW9jaw==' } as never
    throw Error('unexpected request')
  })
  const user = userEvent.setup()
  const view = render(<CoachSpeech text="Review first." />)
  try {
    expect(api).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Read this reply with speech' }))
    const button = await screen.findByRole('button', { name: 'Generate speech' })
    expect(button).toBeDisabled()
    await user.click(screen.getByRole('checkbox'))
    await user.click(button)
    await waitFor(() => expect(screen.getByLabelText('Generated speech')).toBeInTheDocument())
    expect(api).toHaveBeenCalledWith('POST', '/speech/synthesize', {
      revision: 'rev',
      text: 'Review first.',
      approved: true
    })
    expect(screen.getByLabelText('Generated speech')).not.toHaveAttribute('autoplay')
    expect(button).toBeDisabled()
    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:synthetic')
  } finally {
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  }
})

it('saved WAV route rejects wrong response MIME without a fallback', async () => {
  const create = vi.fn(() => 'blob:synthetic')
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: vi.fn() })
  )
  vi.mocked(api).mockImplementation(async (_method, path) => {
    if (path === '/speech/setup')
      return {
        base_url: 'https://speech.example.test/v1',
        model: 'wav-model',
        voice: 'voice',
        response_format: 'wav',
        revision: 'wav-rev',
        secret_name: 'speech_key',
        key_set: true
      } as never
    if (path === '/speech/synthesize')
      return { content_type: 'audio/mpeg', base64: 'VEVTVA==' } as never
    throw Error('unexpected request')
  })
  const user = userEvent.setup()
  const view = render(<CoachSpeech text="Review first." />)
  try {
    await user.click(screen.getByRole('button', { name: 'Read this reply with speech' }))
    const format = await screen.findByLabelText('Speech output format')
    expect(format).toHaveValue('wav')
    expect(format).toBeDisabled()
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Generate speech' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/speech unavailable/i)
    expect(create).not.toHaveBeenCalled()
    expect(
      vi.mocked(api).mock.calls.filter((call) => call[1] === '/speech/synthesize')
    ).toHaveLength(1)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  }
})

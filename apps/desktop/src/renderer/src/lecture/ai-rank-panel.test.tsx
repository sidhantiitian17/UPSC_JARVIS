import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AiRankPanel } from './ai-rank-panel'

vi.mock('../api/client', () => ({ api: vi.fn() }))
describe('explicit lecture AI preview', () => {
  it('sends only after checking a preview and refuses an invented ID', async () => {
    const rows = [
      {
        record: { id: 'abcdefghijk', title: 'First', topic: 'history' },
        reasons: ['Current topic']
      },
      { record: { id: 'ABCDEFGHIJK', title: 'Second', topic: 'economy' }, reasons: ['Due review'] }
    ]
    const mock = vi.mocked(api)
    mock.mockImplementation(async (method) =>
      method === 'GET'
        ? {
            base_url: 'https://router.example.test/v1',
            model: 'local-model',
            revision: 'rev',
            key_set: true
          }
        : { answer: '["L2","L3"]' }
    )
    const onOrdering = vi.fn()
    render(<AiRankPanel rows={rows} onOrdering={onOrdering} />)
    expect(mock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Preview optional AI ordering' }))
    const send = await screen.findByRole('button', { name: 'Send preview to coach' })
    expect(send).toBeDisabled()
    const prompt = screen.getByLabelText('Exact candidate prompt')
    expect(prompt).toHaveTextContent('First')
    expect(prompt).not.toHaveTextContent('abcdefghijk')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(send)
    expect(mock).toHaveBeenLastCalledWith('POST', '/coach/ask', {
      revision: 'rev',
      approved: true,
      question: prompt.textContent
    })
    expect(
      await screen.findByText('AI ordering unavailable or invalid; local ranking kept.')
    ).toBeVisible()
    expect(onOrdering).toHaveBeenLastCalledWith(null)
  })
})

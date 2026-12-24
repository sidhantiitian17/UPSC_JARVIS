import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LectureDiscovery } from './lecture-discovery'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requires verbatim query approval and stages only a canonical link, not provider metadata', async () => {
  const mock = vi.mocked(api).mockImplementation(async (_method, path) => {
    switch (path) {
      case '/lecture-search/setup':
        return { key_set: true, remaining_today: 10 }
      case '/lecture-search/preview':
        return { preview_id: 'preview', query: 'Polity UPSC lecture', topic_id: 'gs.test' }
      case '/lecture-search/approve':
        return { approval_id: 'approved' }
      case '/lecture-search/mcp':
        return { result: { structuredContent: { receipt: 'receipt', count: 2 } } }
      case '/lecture-search/results':
        return {
          source: 'YouTube',
          results: [
            { video_id: 'fixture0001', title: 'Z &amp; Y', channel: 'Official A' },
            { video_id: 'fixture0002', title: 'A < B', channel: 'Official B' }
          ]
        }
      default:
        return null
    }
  })
  const onChoose = vi.fn()
  render(<LectureDiscovery topics={[{ id: 'gs.test', title: 'Polity' }]} onChoose={onChoose} />)
  expect(mock).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Find a lecture' }))
  await screen.findByText('10 local attempts left today')
  fireEvent.change(screen.getByLabelText('Search syllabus topic'), { target: { value: 'gs.test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview exact search' }))
  expect(await screen.findByText('Polity UPSC lecture')).toBeVisible()
  const send = screen.getByRole('button', { name: 'Search YouTube once' })
  expect(send).toBeDisabled()
  expect(mock).not.toHaveBeenCalledWith('POST', '/lecture-search/approve', expect.anything())
  fireEvent.click(screen.getByRole('checkbox', { name: /send this exact query/i }))
  fireEvent.click(send)
  const links = await screen.findAllByRole('link', { name: 'Watch on YouTube' })
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    'https://www.youtube.com/watch?v=fixture0001',
    'https://www.youtube.com/watch?v=fixture0002'
  ])
  expect(screen.getByText('Z &amp; Y')).toBeVisible()
  expect(screen.getByText('A < B')).toBeVisible()
  expect(mock).toHaveBeenCalledWith(
    'POST',
    '/lecture-search/mcp',
    expect.objectContaining({
      method: 'tools/call',
      params: expect.objectContaining({
        name: 'find_youtube_lecture',
        arguments: { approval_id: 'approved' }
      })
    })
  )
  fireEvent.click(screen.getAllByRole('button', { name: 'Use link in my queue' })[0])
  expect(onChoose).toHaveBeenCalledExactlyOnceWith(
    'https://www.youtube.com/watch?v=fixture0001',
    'gs.test'
  )
})

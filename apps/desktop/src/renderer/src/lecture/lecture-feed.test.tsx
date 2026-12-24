import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCoverage, getReviewQueue, getSyllabusTree } from '../api/client'
import { FEED_KEY } from './feed'
import { LectureFeed } from './lecture-feed'

vi.mock('../api/client', () => ({
  getCoverage: vi.fn(async () => []),
  getReviewQueue: vi.fn(async () => []),
  getSyllabusTree: vi.fn(async () => [
    {
      id: 'gs.test',
      title: 'Test topic',
      kind: 'subject',
      children: []
    }
  ])
}))

afterEach(() => localStorage.removeItem(FEED_KEY))

describe('owner lecture queue', () => {
  it('loads study context only on opening and keeps explicit approved canonical links', async () => {
    render(<LectureFeed />)
    expect(getSyllabusTree).not.toHaveBeenCalled()
    expect(getCoverage).not.toHaveBeenCalled()
    expect(getReviewQueue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open lecture feed' }))
    await screen.findAllByRole('option', { name: 'Test topic (gs.test)' })
    fireEvent.change(screen.getByLabelText('Lecture title'), { target: { value: 'Local title' } })
    fireEvent.change(screen.getByLabelText('Direct YouTube watch URL'), {
      target: { value: 'https://youtube.com/watch?v=abcdefghijk&t=90' }
    })
    fireEvent.change(screen.getByLabelText('Syllabus topic'), { target: { value: 'gs.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save lecture' }))
    expect(screen.getByRole('link', { name: 'Open on YouTube' })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=abcdefghijk'
    )
    expect(JSON.parse(localStorage.getItem(FEED_KEY) ?? '[]')).toEqual([
      { id: 'abcdefghijk', title: 'Local title', topic: 'gs.test' }
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save lecture' }))
    expect(screen.getByRole('alert')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Clear saved queue' }))
    expect(screen.queryByRole('link', { name: 'Open on YouTube' })).not.toBeInTheDocument()
    expect(localStorage.getItem(FEED_KEY)).toBeNull()
  })
})

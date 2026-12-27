import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { PictureRow } from './picture-row'
import { showLookPictures } from './use-look-pictures'

const root = document.documentElement
const svg = 'data:image/svg+xml;base64,PHN2Zy8+'
const jpg = 'data:image/jpeg;base64,/9j/4A=='
const use = (look: unknown): void => {
  ;(window as unknown as { jarvis: unknown }).jarvis = { ext: { look } }
}
afterEach(() => {
  showLookPictures(root, {})
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('says plainly that the pictures are missing, and shows picked ones at once', async () => {
  use({
    pictures: async () => ({}),
    add: async () => ({ pictures: { emblem: svg, kaanch: jpg }, unused: ['holiday.jpg'] })
  })
  render(<PictureRow />)
  expect(await screen.findByText(/not on this PC yet/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Add logo and photos' }))
  expect(await screen.findByText(/showing now/)).toBeVisible()
  expect(screen.getByText(/Not used: holiday.jpg/)).toBeVisible()
  expect(screen.getByText('Not on this PC yet: Graphite photo.')).toBeVisible()
  expect(root.dataset.pictures).toBe('emblem kaanch')
})

it('changes nothing when the owner cancels, and says so when copying fails', async () => {
  const add = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('full disk'))
  use({ pictures: async () => ({ emblem: svg, kaanch: jpg, graphite: jpg }), add })
  render(<PictureRow />)
  const button = await screen.findByRole('button', { name: 'Change logo and photos' })
  await userEvent.click(button)
  expect(screen.getByRole('status')).toBeEmptyDOMElement()
  await userEvent.click(button)
  expect(await screen.findByText(/could not be copied/)).toBeVisible()
})

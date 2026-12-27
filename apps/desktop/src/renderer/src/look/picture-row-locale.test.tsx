import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { Locale } from '../i18n/catalogue'
import { LocaleProvider } from '../i18n/locale-context'
import { PictureRow } from './picture-row'

const row = (locale: Locale): React.JSX.Element => (
  <LocaleProvider locale={locale}>
    <PictureRow />
  </LocaleProvider>
)

afterEach(() => vi.unstubAllGlobals())

it('translates local photo controls and keeps selected filenames unchanged on locale switch', async () => {
  const pictures = vi.fn().mockResolvedValue({})
  const add = vi.fn().mockResolvedValue({ pictures: {}, unused: ['My Photo.JPG'] })
  vi.stubGlobal('jarvis', { ext: { look: { pictures, add } } })
  const view = render(row('hi'))

  const button = await screen.findByRole('button', { name: 'लोगो और फ़ोटो जोड़ें' })
  expect(screen.getByText(/emblem\.svg, kaanch\.jpg और graphite\.jpg/)).toHaveTextContent(
    'इनकी कॉपी इसी पीसी पर बनती है। इन्हें कहीं भेजा नहीं जाता।'
  )
  expect(add).not.toHaveBeenCalled()
  await userEvent.click(button)
  expect(await screen.findByText(/इन फ़ाइलों का इस्तेमाल नहीं हुआ: My Photo\.JPG/)).toBeVisible()
  view.rerender(row('en'))
  expect(screen.getByRole('button', { name: 'Add logo and photos' })).toBeVisible()
  expect(screen.getByText(/Not used: My Photo\.JPG/)).toBeVisible()
  expect(pictures).toHaveBeenCalledTimes(1)
  expect(add).toHaveBeenCalledTimes(1)
})

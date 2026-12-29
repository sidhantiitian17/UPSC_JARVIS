import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EssayReading } from './essay-reading'
import { ESSAY_READING_SITES } from './essay-reading-sites'
import EssayReadingSlot from '../slots/mains.bottom.20.essay-reading'

describe('EssayReading', () => {
  it('lists all 5 curated essay reading websites with safe external links', () => {
    render(<EssayReading />)

    expect(screen.getByRole('heading', { name: 'Essay reading websites' })).toBeVisible()
    expect(ESSAY_READING_SITES).toHaveLength(5)

    for (const site of ESSAY_READING_SITES) {
      const link = screen.getByRole('link', { name: site.name })
      expect(link).toHaveAttribute('href', site.url)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(screen.getByText(site.bestFor)).toBeVisible()
      expect(screen.getByText(site.notes)).toBeVisible()
    }

    const expectedUrls = [
      'https://aeon.co',
      'https://psyche.co',
      'https://www.themarginalian.org',
      'https://1000wordphilosophy.com',
      'https://www.theindiaforum.in'
    ]
    expect(ESSAY_READING_SITES.map((s) => s.url)).toEqual(expectedUrls)
  })

  it('includes the section to use and source attribution without auto-fetching', () => {
    render(<EssayReadingSlot />)

    expect(screen.getAllByText('Essays')).toHaveLength(2)
    expect(screen.getByText('Guides')).toBeVisible()
    expect(screen.getByText('Search')).toBeVisible()
    expect(screen.getByText('Articles')).toBeVisible()

    const sourceLink = screen.getByRole('link', {
      name: 'Read this for Essay — UPSC with Akshita'
    })
    expect(sourceLink).toHaveAttribute('href', 'https://www.youtube.com/watch?v=VQ5ZAjaDiSM')
    expect(sourceLink).toHaveAttribute('target', '_blank')
    expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/nothing is fetched automatically/i)).toBeVisible()
  })
})

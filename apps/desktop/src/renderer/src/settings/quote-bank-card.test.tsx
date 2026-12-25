import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QuoteApiItem } from '../quotes/quote-popup'
import { QuoteBankCard } from './quote-bank-card'

function mockQuotesApi(): QuoteApiItem[] {
  const rows: QuoteApiItem[] = []
  let deleted = false
  ;(window as unknown as { jarvis?: unknown }).jarvis = {
    api: vi.fn(
      async ({
        method,
        path,
        body
      }: {
        method: string
        path: string
        body?: Record<string, unknown>
      }) => {
        if (method === 'GET' && path === '/quotes') {
          return { status: 200, body: [...rows] }
        }
        if (method === 'GET' && path === '/quotes/popups') {
          if (deleted) return new Promise<never>(() => {})
          return {
            status: 200,
            body: rows.filter((r) => r.owner_verified && r.source_excerpt.includes(r.text))
          }
        }
        if (method === 'POST' && path === '/quotes' && body) {
          const item: QuoteApiItem = {
            id: String(body.id),
            text: String(body.text),
            author: String(body.author),
            source_title: String(body.source_title),
            citation: String(body.citation),
            public_domain_basis: String(body.public_domain_basis),
            source_excerpt: String(body.source_excerpt),
            mains_use_hint: body.mains_use_hint ? String(body.mains_use_hint) : null,
            owner_verified: false,
            created_at: '2026-12-25T00:00:00Z'
          }
          rows.push(item)
          return { status: 201, body: item }
        }
        const verifyMatch = path.match(/^\/quotes\/([^/]+)\/verify$/)
        if (method === 'PUT' && verifyMatch && body) {
          const id = decodeURIComponent(verifyMatch[1])
          const found = rows.find((r) => r.id === id)
          if (!found) return { status: 404, body: { detail: 'not found' } }
          found.owner_verified = body.confirmed === true
          return { status: 200, body: { ...found } }
        }
        const delMatch = path.match(/^\/quotes\/([^/]+)$/)
        if (method === 'DELETE' && delMatch) {
          const id = decodeURIComponent(delMatch[1])
          const idx = rows.findIndex((r) => r.id === id)
          if (idx === -1) return { status: 404, body: { detail: 'not found' } }
          rows.splice(idx, 1)
          deleted = true
          return { status: 204, body: null }
        }
        return { status: 404, body: null }
      }
    )
  }
  return rows
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('QuoteBankCard (M12.7, M12.9)', () => {
  it('saves via /quotes API (no localStorage), verifies, persists across remount, shows popup only when verified, and deletes', async () => {
    mockQuotesApi()
    const { unmount } = render(<QuoteBankCard />)
    await waitFor(() => expect(screen.getByText(/0 verified/)).toBeVisible())

    fireEvent.change(screen.getByLabelText('Quote text'), {
      target: { value: 'Justice, social, economic and political' }
    })
    fireEvent.change(screen.getByLabelText('Quote author'), {
      target: { value: 'Constituent Assembly of India' }
    })
    fireEvent.change(screen.getByLabelText('Source title'), {
      target: { value: 'Constitution of India' }
    })
    fireEvent.change(screen.getByLabelText('Citation'), {
      target: { value: 'Preamble, 1949' }
    })
    fireEvent.change(screen.getByLabelText('Public-domain basis'), {
      target: { value: 'Constitutional text' }
    })
    fireEvent.change(screen.getByLabelText('Source excerpt'), {
      target: { value: 'We secure Justice, social, economic and political to all citizens.' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add unverified quote' }))

    expect(await screen.findByText(/Unverified/)).toBeVisible()
    expect(screen.queryByRole('region', { name: 'Verified quote popup' })).toBeNull()
    expect(window.localStorage.length).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    expect(await screen.findByRole('region', { name: 'Verified quote popup' })).toBeVisible()
    expect(screen.getByText(/1 verified/)).toBeVisible()

    // Simulate restart/remount: reloads strictly from /quotes API.
    unmount()
    render(<QuoteBankCard />)
    expect(await screen.findByRole('region', { name: 'Verified quote popup' })).toBeVisible()
    expect(screen.getByText(/1 verified/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getByText(/0 verified/)).toBeVisible())
    expect(screen.queryByRole('region', { name: 'Verified quote popup' })).toBeNull()
  })

  it('rejects paraphrased quotes that do not match the excerpt verbatim', async () => {
    mockQuotesApi()
    render(<QuoteBankCard />)
    await waitFor(() => expect(screen.getByText(/0 verified/)).toBeVisible())
    fireEvent.change(screen.getByLabelText('Quote text'), {
      target: { value: 'Not in excerpt' }
    })
    fireEvent.change(screen.getByLabelText('Quote author'), { target: { value: 'Author' } })
    fireEvent.change(screen.getByLabelText('Source title'), { target: { value: 'Title' } })
    fireEvent.change(screen.getByLabelText('Citation'), { target: { value: 'p. 1' } })
    fireEvent.change(screen.getByLabelText('Public-domain basis'), { target: { value: 'PD' } })
    fireEvent.change(screen.getByLabelText('Source excerpt'), {
      target: { value: 'Completely different source passage.' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add unverified quote' }))
    expect(
      await screen.findByText('Quote must match the public-domain excerpt verbatim.')
    ).toBeVisible()
  })
})

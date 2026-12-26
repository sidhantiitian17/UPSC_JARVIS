import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { TopperDiff } from './topper-diff'

const copy = {
  id: 3,
  title: 'mine.pdf',
  kind: 'pdf',
  sha256: 'a'.repeat(64),
  byte_size: 100,
  has_reference_text: true,
  source_declaration: 'own',
  rights_attested_at: '2026-12-25T00:00:00Z',
  created_at: '2026-12-25T00:00:00Z',
  annotation: 'saved note'
}

it('gates upload on rights attestation and shows paragraph/word diff + saved annotation', async () => {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.method === 'GET') return { status: 200, body: { copies: [copy] } }
    if (req.path.endsWith('/diff'))
      return {
        status: 200,
        body: {
          copy_id: 3,
          attempt_id: 12,
          attempt_revision: 2,
          paragraphs: [
            {
              status: 'changed',
              mine: 'Trust.',
              reference: 'Trust and dialogue.',
              word_ops: [
                { op: 'equal', text: 'Trust' },
                { op: 'insert', text: 'and dialogue.' }
              ]
            }
          ],
          counts: {
            mine_paragraphs: 1,
            reference_paragraphs: 1,
            mine_words: 1,
            reference_words: 3,
            mine_only_words: 0,
            reference_only_words: 2
          },
          note: 'Structural paragraph/word differences only. Not a score, grade, or proof of topper status.'
        }
      }
    return { status: 200, body: {} }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const user = userEvent.setup()
  render(<TopperDiff attempt={{ id: 12, revision: 2, status: 'submitted' }} />)
  await user.click(screen.getByRole('button', { name: /Topper diff/ }))
  const file = screen.getByLabelText(/Upload PDF or image copy/)
  expect(file).toBeDisabled()
  await user.click(screen.getByLabelText(/I attest I have the rights/))
  expect(file).toBeDisabled()
  await user.click(screen.getByLabelText(/not a paywalled or scraped/))
  expect(file).toBeEnabled()
  expect(await screen.findByText(/mine\.pdf/)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /Compare paragraphs/ }))
  expect(await screen.findByText(/and dialogue\./)).toBeTruthy()
  expect(screen.getByText(/Legend:/)).toBeTruthy()
  expect(screen.getByText('changed wording')).toBeTruthy()
  expect(screen.getByLabelText(/Saved private annotation/)).toHaveValue('saved note')
  expect(screen.queryByText(/verified topper/i)).toBeNull()
})

it('reads a copy with local OCR as an unsaved suggestion, saving only on explicit press', async () => {
  const calls: { method: string; path: string; body?: unknown }[] = []
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    calls.push(req)
    if (req.method === 'GET')
      return {
        status: 200,
        body: { copies: [{ ...copy, kind: 'png', has_reference_text: false }] }
      }
    if (req.path.endsWith('/ocr-preview'))
      return {
        status: 200,
        body: {
          copy_id: 3,
          text: 'Trust builds federalism.',
          status: 'machine-suggestion',
          limitations: 'Local OCR machine suggestion, correct before saving.'
        }
      }
    return { status: 200, body: { ...copy, has_reference_text: true } }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const user = userEvent.setup()
  render(<TopperDiff attempt={{ id: 12, revision: 2, status: 'submitted' }} />)
  await user.click(screen.getByRole('button', { name: /Topper diff/ }))
  await user.click(await screen.findByRole('button', { name: /Read this copy with local OCR/ }))
  const box = await screen.findByLabelText(/Corrected reference text/)
  expect(box).toHaveValue('Trust builds federalism.')
  expect(screen.getByText(/machine suggestion, correct before saving/i)).toBeTruthy()
  expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  await user.clear(box)
  await user.type(box, 'Trust builds federalism and dialogue.')
  expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  await user.click(screen.getByRole('button', { name: /Save corrected text/ }))
  const put = calls.find((c) => c.method === 'PUT')
  expect(put?.path).toBe('/mains/topper-copies/3/reference-text')
  expect(put?.body).toEqual({
    reference_text: 'Trust builds federalism and dialogue.',
    confirm: true
  })
})

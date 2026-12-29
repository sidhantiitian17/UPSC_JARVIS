import { createHash } from 'node:crypto'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { NativeSourceEligibility } from './native-source-eligibility'

type Question = components['schemas']['MainsQuestionOut']
const prompt = 'Explain the invented orchard.'
const pin = 'a'.repeat(64)
const challenge = 'b'.repeat(64)
const raster = 'c'.repeat(64)
const digest = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex')
const question: Question = {
  id: 1,
  prompt,
  topic: 'Invented',
  marks: 10,
  provenance: 'manual-supplied',
  attribution: '',
  revision: 0,
  origin: 'official-pdf',
  paper: 'gs-1',
  year: 2020,
  word_limit: 150,
  source_url: 'https://upsc.gov.in/fixture.pdf',
  source_sha256: pin,
  source_page: 1,
  source_number: '4'
}
const source = {
  year: 2020,
  slot: 'gs-1',
  choice: '',
  status: 'pending-check',
  revision: 'd'.repeat(64),
  document_id: 3,
  document_sha256: pin
}
// Only an invented PNG header, with synthetic load event dimension assertions.
const png = new Uint8Array(24)
png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
new DataView(png.buffer).setUint32(16, 810)
new DataView(png.buffer).setUint32(20, 66)
const preflight = {
  status: 'confirmation-required',
  proof: 'native-exact-whole-question',
  challenge_digest: challenge,
  crop_raster_sha256: raster,
  native_transcription_sha256: digest(prompt),
  eligible_for_candidate_preview: false,
  owner_reviewed: false,
  owner_verified: false,
  importable: false
}
const image = {
  challenge_digest: challenge,
  crop_raster_sha256: raster,
  content_type: 'image/png',
  width: 810,
  height: 66,
  png_base64: Buffer.from(png).toString('base64'),
  png_sha256: digest(png),
  eligible_for_candidate_preview: false
}
const doc = {
  id: 3,
  title: 'Invented original',
  kind: 'pdf',
  scanned: false,
  sha256: pin,
  page_count: 2
}
const expected = {
  mains_question_id: 1,
  question_revision: 0,
  year: 2020,
  paper: 'gs-1',
  language: 'en',
  question_number: 4,
  subpart: null,
  question_prompt_sha256: digest(prompt),
  paper_document_id: 3,
  paper_sha256: pin,
  question_page: 1,
  archive_revision: source.revision,
  crop: { left: 45, bottom: 721, right: 450, top: 754 },
  transcription_sha256: digest(prompt)
}
const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  gateRevision: 0,
  privacyRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
const api = vi.fn()
let currentDoc = doc
let currentImage = image
let currentPreflight = preflight

beforeEach(() => {
  Object.assign(gate, {
    annotationsLocked: false,
    privacyPending: false,
    privacyUncertain: false,
    gateRevision: 0,
    privacyRevision: 0
  })
  currentDoc = doc
  currentImage = image
  currentPreflight = preflight
  api.mockReset()
  api.mockImplementation(async ({ path }: { path: string }) => {
    if (path === '/mains/archive/association/status') return { status: 200, body: source }
    if (path === '/library/documents/3') return { status: 200, body: currentDoc }
    if (path === '/ncert-tags/mains-native-source-preflight')
      return { status: 200, body: currentPreflight }
    if (path === '/ncert-tags/mains-native-source-crop') return { status: 200, body: currentImage }
    if (path === '/ncert-tags/mains-native-source-confirm')
      return {
        status: 200,
        body: {
          ...preflight,
          status: 'native-source-eligible',
          eligible_for_candidate_preview: true
        }
      }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  vi.stubGlobal('crypto', {
    subtle: {
      digest: async (_algorithm: string, bytes: ArrayBuffer) =>
        Uint8Array.from(createHash('sha256').update(new Uint8Array(bytes)).digest()).buffer
    }
  })
})
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
  vi.unstubAllGlobals()
})
async function openAndCheck(): Promise<void> {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Check local Mains source' }))
  await screen.findByText('Invented original')
  for (const [label, value] of Object.entries({
    Left: '45',
    Bottom: '721',
    Right: '450',
    Top: '754'
  })) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  await user.click(screen.getByRole('button', { name: 'Check exact native crop' }))
}
function loadImage(): void {
  const node = screen.getByAltText('Exact local original question crop')
  Object.defineProperty(node, 'naturalWidth', { value: 810, configurable: true })
  Object.defineProperty(node, 'naturalHeight', { value: 66, configurable: true })
  fireEvent.load(node)
}
it('shows exact source first and only confirms after image load and affirmative action', async () => {
  render(<NativeSourceEligibility question={question} />)
  expect(api).not.toHaveBeenCalled()
  await openAndCheck()
  await screen.findByAltText('Exact local original question crop')
  expect(screen.getByText(challenge)).toBeVisible()
  expect(screen.getByText(prompt)).toBeVisible()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/ncert-tags/mains-native-source-preflight',
    body: expected
  })
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/ncert-tags/mains-native-source-crop',
    body: { ...expected, expected_digest: challenge }
  })
  const button = screen.getByRole('button', { name: 'Confirm this exact native source' })
  expect(button).toBeDisabled()
  loadImage()
  expect(button).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(button)
  expect(
    await screen.findByText(
      'Eligible for candidate preview only. No NCERT passage checked and no tag saved.'
    )
  ).toBeVisible()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/ncert-tags/mains-native-source-confirm',
    body: { ...expected, expected_digest: challenge, confirmed: true }
  })
  expect(api.mock.calls.some(([x]) => /install|\/receipt-preview/.test(x.path))).toBe(false)
})
it('holds a scanned original without sending crop or confirmation requests', async () => {
  currentDoc = { ...doc, scanned: true }
  render(<NativeSourceEligibility question={question} />)
  await userEvent.click(screen.getByRole('button', { name: 'Check local Mains source' }))
  expect(await screen.findByText(/Scanned original is held/)).toBeVisible()
  expect(api.mock.calls.some(([x]) => x.path.includes('native-source'))).toBe(false)
})
it('holds mismatched pixels and never permits confirmation', async () => {
  currentImage = { ...image, png_sha256: 'e'.repeat(64) }
  render(<NativeSourceEligibility question={question} />)
  await openAndCheck()
  expect(await screen.findByRole('alert')).toHaveTextContent('held')
  expect(screen.queryByAltText('Exact local original question crop')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Confirm this exact native source' })).toBeNull()
})
it('clears proof, crop and confirmation after the selected geometry changes', async () => {
  render(<NativeSourceEligibility question={question} />)
  await openAndCheck()
  await screen.findByAltText('Exact local original question crop')
  loadImage()
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.clear(screen.getByLabelText('Left'))
  expect(screen.queryByAltText('Exact local original question crop')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Confirm this exact native source' })).toBeNull()
  expect(api.mock.calls.some(([x]) => x.path.endsWith('confirm'))).toBe(false)
})
it('does not retain stale challenge on selected question replacement', async () => {
  const view = render(<NativeSourceEligibility question={question} />)
  await openAndCheck()
  await screen.findByAltText('Exact local original question crop')
  view.rerender(<NativeSourceEligibility question={{ ...question, id: 2, source_number: '5' }} />)
  expect(screen.queryByAltText('Exact local original question crop')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Confirm this exact native source' })).toBeNull()
})
it.each([
  { source_number: '4a' },
  { source_number: '20' },
  { revision: 1 },
  { paper: 'gs-2' as const }
])('shows unsupported scope and performs no API work: %j', async (change) => {
  render(<NativeSourceEligibility question={{ ...question, ...change }} />)
  expect(screen.getByText(/Source eligibility held/)).toBeVisible()
  expect(api).not.toHaveBeenCalled()
})
it('refuses success if returned preflight unexpectedly asserts owner review', async () => {
  currentPreflight = { ...preflight, owner_reviewed: true }
  render(<NativeSourceEligibility question={question} />)
  await openAndCheck()
  expect(await screen.findByRole('alert')).toHaveTextContent('held')
  await waitFor(() =>
    expect(api.mock.calls.some(([x]) => x.path.endsWith('/mains-native-source-crop'))).toBe(false)
  )
})

it('removes the private crop and confirmation during recall/privacy changes', async () => {
  const view = render(<NativeSourceEligibility question={question} />)
  await openAndCheck()
  await screen.findByAltText('Exact local original question crop')
  loadImage()
  await userEvent.click(screen.getByRole('checkbox'))
  gate.privacyPending = true
  view.rerender(<NativeSourceEligibility question={question} />)
  expect(screen.queryByAltText('Exact local original question crop')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Confirm this exact native source' })).toBeNull()
  gate.privacyPending = false
  gate.privacyRevision++
  view.rerender(<NativeSourceEligibility question={question} />)
  expect(screen.getByRole('button', { name: 'Check local Mains source' })).toBeVisible()
  expect(api.mock.calls.some(([x]) => x.path.endsWith('confirm'))).toBe(false)
})

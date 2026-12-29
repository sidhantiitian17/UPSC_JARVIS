import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import BookletViewer from './booklet-viewer'

const pdf = vi.hoisted(() => ({
  getDocument: vi.fn(),
  GlobalWorkerOptions: { workerSrc: '' },
  AnnotationMode: { DISABLE: 0 }
}))
vi.mock('pdfjs-dist', () => pdf)
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/bundled-worker.mjs' }))

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- infer the mock call signatures
function fixture(pages = 2, width = 9_000, height = 11_000) {
  const cancel = vi.fn()
  const cleanup = vi.fn()
  const draw = vi.fn(() => ({ promise: Promise.resolve(), cancel }))
  const getPage = vi.fn(async (page: number) => ({
    page,
    getViewport: ({ scale }: { scale: number }) => ({
      width: width * scale,
      height: height * scale
    }),
    render: draw,
    cleanup
  }))
  const destroy = vi.fn(async () => undefined)
  pdf.getDocument.mockReturnValue({
    promise: Promise.resolve({ numPages: pages, getPage }),
    destroy
  })
  return { getPage, draw, cancel, cleanup, destroy }
}

beforeEach(() => vi.clearAllMocks())

it('loads only bytes, bounds the canvas, disables annotations, and keeps one page', async () => {
  const user = userEvent.setup()
  const { getPage, draw, destroy } = fixture()
  const bytes = Uint8Array.from([1, 2, 3]).buffer
  const painted = vi.fn()
  const view = render(<BookletViewer bytes={bytes} onPageRendered={painted} />)
  const first = (await screen.findByRole('img', {
    name: 'Original booklet page 1'
  })) as HTMLCanvasElement
  const config = pdf.getDocument.mock.calls[0][0]
  expect(config).toMatchObject({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
    useWasm: false,
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    stopAtErrors: true
  })
  expect(config.data.buffer).not.toBe(bytes)
  // PDF.js requires a directory-like value; this one is the app's own folder.
  expect(config.wasmUrl).toMatch(/\/pdfjs\/$/)
  expect(new URL(config.wasmUrl).origin).toBe(window.location.origin)
  expect(config).not.toHaveProperty('url')
  expect(config).not.toHaveProperty('cMapUrl')
  expect(config).not.toHaveProperty('standardFontDataUrl')
  expect(draw).toHaveBeenCalledWith(expect.objectContaining({ annotationMode: 0, canvas: first }))
  expect(first.width * first.height).toBeLessThanOrEqual(2_000_000)
  expect(first.height).toBeLessThanOrEqual(1800)
  expect(screen.queryByRole('link')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Next page' }))
  const second = (await screen.findByRole('img', {
    name: 'Original booklet page 2'
  })) as HTMLCanvasElement
  expect(first.width).toBe(0)
  expect(screen.getAllByRole('img')).toHaveLength(1)
  expect(getPage.mock.calls).toEqual([[1], [2]])
  expect(painted.mock.calls).toEqual([[1], [2]])
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  view.unmount()
  expect(second.width).toBe(0)
  expect(destroy).toHaveBeenCalledTimes(1)
})

it('refuses over-cap page counts without requesting any pages', async () => {
  const { getPage, destroy } = fixture(301)
  render(<BookletViewer bytes={new ArrayBuffer(1)} />)
  expect(await screen.findByText(/could not open/i)).toBeVisible()
  expect(getPage).not.toHaveBeenCalled()
  expect(destroy).toHaveBeenCalledTimes(1)
})

it('refuses invalid geometry without requesting a render', async () => {
  const { draw } = fixture(1, Infinity)
  const painted = vi.fn()
  render(<BookletViewer bytes={new ArrayBuffer(1)} onPageRendered={painted} />)
  expect(await screen.findByText(/could not render/i)).toBeVisible()
  expect(draw).not.toHaveBeenCalled()
  expect(painted).not.toHaveBeenCalled()
  expect(screen.queryByRole('img')).toBeNull()
})

it('cancels a pending render and never publishes its stale canvas', async () => {
  let finish: () => void = () => undefined
  const { draw, cancel, destroy } = fixture()
  draw.mockReturnValueOnce({
    promise: new Promise<void>((resolve) => {
      finish = resolve
    }),
    cancel
  })
  const view = render(<BookletViewer bytes={new ArrayBuffer(1)} />)
  await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
  view.unmount()
  await act(async () => finish())
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(destroy).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('img')).toBeNull()
})

it('caps aggregate PDF.js scratch canvases and reclaims their budget', async () => {
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    // getContext has several overloads and their order differs between machines, so name none.
    .mockReturnValue({} as never)
  fixture(1)
  try {
    render(<BookletViewer bytes={new ArrayBuffer(1)} />)
    await screen.findByRole('img', { name: 'Original booklet page 1' })
    const { CanvasFactory } = pdf.getDocument.mock.calls[0][0]
    const factory = new CanvasFactory()
    expect(() => factory.create(4097, 1)).toThrow(/limit/)
    // One full official scan page plus its half-size copy must fit.
    const scan = factory.create(2593, 3333)
    const half = factory.create(1297, 1667)
    factory.destroy(scan)
    factory.destroy(half)
    const a = factory.create(4000, 2000)
    const b = factory.create(4000, 2000)
    expect(() => factory.create(1, 1)).toThrow(/budget/)
    factory.destroy(a)
    expect(a.canvas).toBeNull()
    const c = factory.create(4000, 2000)
    factory.destroy(b)
    factory.destroy(c)
  } finally {
    context.mockRestore()
  }
})

it('drops a loading worker and ignores late document completion after close', async () => {
  const { getPage, destroy } = fixture()
  let finish: () => void = () => undefined
  pdf.getDocument.mockReturnValueOnce({
    promise: new Promise((resolve) => {
      finish = () => resolve({ numPages: 1, getPage })
    }),
    destroy
  })
  const view = render(<BookletViewer bytes={new ArrayBuffer(1)} />)
  await vi.waitFor(() => expect(pdf.getDocument).toHaveBeenCalledTimes(1))
  view.unmount()
  await act(async () => finish())
  expect(destroy).toHaveBeenCalledTimes(1)
  expect(getPage).not.toHaveBeenCalled()
})

it('destroys the pending document after a page timeout, disabling further page work', async () => {
  const { getPage, destroy } = fixture()
  getPage.mockImplementation(() => new Promise(() => undefined))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    render(<BookletViewer bytes={new ArrayBuffer(1)} />)
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    await act(async () => {
      await vi.dynamicImportSettled()
    })
    expect(getPage).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_001)
    })
    expect(screen.getByText(/could not render/i)).toBeVisible()
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('unverified private PDF uses accurate labels, without claiming historical original', async () => {
  fixture()
  render(<BookletViewer bytes={new ArrayBuffer(1)} unverified />)
  expect(await screen.findByRole('img', { name: 'Local PDF page 1' })).toBeVisible()
  expect(screen.getByRole('region', { name: 'Unverified private PDF preview' })).toBeVisible()
  expect(
    screen.queryByRole('region', { name: 'Checked original PDF preview' })
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'Original booklet page 1' })).not.toBeInTheDocument()
})

it('updates current canvas label, controls and page status EN-HI-EN without reloading or redrawing on locale change', async () => {
  const { getPage, draw, destroy } = fixture()
  const bytes = Uint8Array.from([1, 2, 3]).buffer
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BookletViewer bytes={bytes} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  const first = await screen.findByRole('img', { name: 'Original booklet page 1' })
  rerender(view('hi'))
  expect(screen.getByRole('img', { name: 'मूल प्रश्नपत्र पृष्ठ 1' })).toBe(first)
  expect(screen.getByText('पृष्ठ 1 / 2')).toBeVisible()
  expect(draw).toHaveBeenCalledTimes(1)
  expect(pdf.getDocument).toHaveBeenCalledTimes(1)
  expect(destroy).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'अगला पृष्ठ' }))
  const second = await screen.findByRole('img', { name: 'मूल प्रश्नपत्र पृष्ठ 2' })
  rerender(view('en'))
  expect(screen.getByRole('img', { name: 'Original booklet page 2' })).toBe(second)
  expect(getPage.mock.calls).toEqual([[1], [2]])
  expect(draw).toHaveBeenCalledTimes(2)
  expect(pdf.getDocument).toHaveBeenCalledTimes(1)
})

import { beforeEach, expect, it, vi } from 'vitest'
import { pdfjsEngine } from './pdfjs-engine'

type Task = { page: number; cancelled: boolean; finish: () => void }
const tasks: Task[] = []
const busy = new Set<unknown>()

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.mjs' }))
// Like PDF.js: one canvas refuses a second render until the first has really settled.
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  TextLayer: class {
    render = async (): Promise<void> => undefined
    cancel = (): void => undefined
  },
  getDocument: () => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      numPages: 9,
      getPage: async (page: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 100 * page * scale,
          height: 100 * scale,
          scale,
          userUnit: 1
        }),
        streamTextContent: () => null,
        render: ({ canvas }: { canvas: unknown }) => {
          if (busy.has(canvas)) throw new Error('Cannot use the same canvas')
          busy.add(canvas)
          const task: Task = { page, cancelled: false, finish: () => undefined }
          const promise = new Promise<void>((resolve, reject) => {
            task.finish = () => {
              busy.delete(canvas)
              if (task.cancelled) reject(new Error('cancelled'))
              else resolve()
            }
          })
          tasks.push(task)
          return {
            promise,
            cancel: () => {
              task.cancelled = true
              setTimeout(task.finish, 5)
            }
          }
        }
      })
    })
  })
}))

beforeEach(() => {
  tasks.length = 0
  busy.clear()
})

it('lets only the newest page draw when pages change during a slow render', async () => {
  const doc = await pdfjsEngine.open(new Uint8Array())
  const canvas = document.createElement('canvas')
  const layer = document.createElement('div')
  const draw = async (n: number): Promise<void> => (await doc.getPage(n)).render(canvas, layer, 1)

  const first = draw(1)
  first.catch(() => undefined)
  await vi.waitFor(() => expect(tasks).toHaveLength(1))
  const second = draw(2)
  second.catch(() => undefined)
  const third = draw(3)
  await expect(first).rejects.toThrow()
  await expect(second).rejects.toThrow()
  await vi.waitFor(() => expect(tasks.at(-1)?.page).toBe(3))
  tasks.at(-1)?.finish()
  await third
  expect(tasks.map((t) => t.page)).toEqual([1, 3])
  expect(canvas.width).toBe(300)
})

it('draws the next page normally after a finished one', async () => {
  const doc = await pdfjsEngine.open(new Uint8Array())
  const canvas = document.createElement('canvas')
  const layer = document.createElement('div')
  for (const n of [1, 2]) {
    const drawn = (await doc.getPage(n)).render(canvas, layer, 1)
    await vi.waitFor(() => expect(tasks).toHaveLength(n))
    tasks[n - 1].finish()
    await drawn
  }
  expect(tasks.some((t) => t.cancelled)).toBe(false)
})

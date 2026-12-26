import { describe, expect, it } from 'vitest'
import { follow, placeLeft } from './topic-trail'

const A = 1
const B = 2
const C = 3
const start = new Map()

describe('topic trail', () => {
  it('goes back to the exact place while the topic is the same', () => {
    const trail = follow(
      start,
      { documentId: A, page: 40, scrollTop: 310, zoom: 1.25 },
      { documentId: B, page: 200 }
    )
    const left = { page: 40, scrollTop: 310, zoom: 1.25 }
    expect(placeLeft(trail, { documentId: B, page: 200 }, A)).toEqual(left)
    expect(placeLeft(trail, { documentId: B, page: 201 }, A)).toEqual(left)
    expect(placeLeft(trail, { documentId: B, page: 202 }, A)).toBeUndefined()
    expect(placeLeft(trail, { documentId: B, page: 200 }, C)).toBeUndefined()
  })

  it('remembers every book of the topic, and none after reading on', () => {
    const toB = follow(start, { documentId: A, page: 40 }, { documentId: B, page: 200 })
    const toC = follow(toB, { documentId: B, page: 201, scrollTop: 90 }, { documentId: C, page: 7 })
    expect(placeLeft(toC, { documentId: C, page: 7 }, A)?.page).toBe(40)
    expect(placeLeft(toC, { documentId: C, page: 7 }, B)).toMatchObject({
      page: 201,
      scrollTop: 90
    })
    const later = follow(toC, { documentId: C, page: 60 }, { documentId: B, page: 320 })
    expect(placeLeft(later, { documentId: B, page: 320 }, A)).toBeUndefined()
    expect(placeLeft(later, { documentId: B, page: 320 }, C)?.page).toBe(60)
  })

  it('keeps the scroll of a book that is opened again where it was left', () => {
    const toB = follow(
      start,
      { documentId: A, page: 40, scrollTop: 310 },
      { documentId: B, page: 200 }
    )
    const back = follow(toB, { documentId: B, page: 200 }, { documentId: A, page: 40 })
    expect(back.get(A)).toMatchObject({ page: 40, scrollTop: 310 })
  })
})

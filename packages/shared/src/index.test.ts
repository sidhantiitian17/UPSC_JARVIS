import { describe, expect, it } from 'vitest'
import { APP_NAME, SCREENS } from './index'

describe('shared constants', () => {
  it('names the app and lists twelve unique screens', () => {
    expect(APP_NAME).toBe('UPSC JARVIS')
    expect(SCREENS).toHaveLength(12)
    expect(new Set(SCREENS).size).toBe(12)
  })
})

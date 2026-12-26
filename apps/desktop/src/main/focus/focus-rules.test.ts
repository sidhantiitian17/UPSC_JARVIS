import { describe, expect, it } from 'vitest'
import { classifyWindow } from '@jarvis/shared'

describe('Focus Guard window classification', () => {
  it.each([
    [{ app: 'Adobe Acrobat', title: 'Laxmikanth.pdf' }, 'study'],
    [{ app: 'SumatraPDF', title: 'polity.pdf' }, 'study'],
    [{ app: 'Obsidian', title: 'Vault' }, 'study'],
    [{ app: 'Anki', title: 'Reviewing' }, 'study'],
    [{ app: 'Steam', title: 'Library' }, 'distraction'],
    [{ app: 'VALORANT', title: 'VALORANT' }, 'distraction'],
    [{ app: 'File Explorer', title: 'Downloads' }, 'neutral'],
    [{ app: 'Notepad', title: 'todo.txt' }, 'neutral']
  ])('%j is %s', (win, expected) => {
    expect(classifyWindow(win)).toBe(expected)
  })

  it('classifies a browser by the title keywords', () => {
    expect(classifyWindow({ app: 'Google Chrome', title: 'Instagram' })).toBe('distraction')
    expect(classifyWindow({ app: 'Microsoft Edge', title: 'Reels - Facebook' })).toBe('distraction')
    expect(classifyWindow({ app: 'Google Chrome', title: 'Drishti IAS - Polity notes' })).toBe(
      'study'
    )
    expect(classifyWindow({ app: 'Firefox', title: 'Inbox (3) - Gmail' })).toBe('neutral')
  })

  it('a study keyword wins over a distraction keyword in a browser title', () => {
    expect(classifyWindow({ app: 'Google Chrome', title: 'UPSC Polity lecture - YouTube' })).toBe(
      'study'
    )
  })

  it('does not treat a non-browser app as a distraction because of its title', () => {
    expect(classifyWindow({ app: 'Notepad', title: 'youtube ideas.txt' })).toBe('neutral')
  })

  it('ignores JARVIS and the OpenPets window', () => {
    expect(classifyWindow({ app: 'UPSC JARVIS', title: 'Today' })).toBeNull()
    expect(classifyWindow({ app: 'openpets', title: 'OpenPets Default Pet' })).toBeNull()
    expect(
      classifyWindow({
        app: 'electron',
        title: 'x',
        path: 'C:\\Users\\me\\AppData\\Local\\Programs\\openpets\\openpets.exe'
      })
    ).toBeNull()
  })

  it('returns only a category: no title leaks out', () => {
    const r = classifyWindow({ app: 'Google Chrome', title: 'Secret bank statement' })
    expect(r).toBe('neutral')
    expect(JSON.stringify(r)).not.toContain('Secret')
  })
})

describe('custom app rules (M13.3)', () => {
  it("the owner's rule wins over the built-in rules, matching the whole app name", () => {
    expect(classifyWindow({ app: 'Steam' }, [{ app: 'steam', category: 'neutral' }])).toBe(
      'neutral'
    )
    expect(
      classifyWindow({ app: 'My Game' }, [{ app: ' My Game ', category: 'distraction' }])
    ).toBe('distraction')
    expect(classifyWindow({ app: 'Anki' }, [{ app: 'Anki', category: 'distraction' }])).toBe(
      'distraction'
    )
    // A rule for a different app changes nothing.
    expect(classifyWindow({ app: 'Steam' }, [{ app: 'Stea', category: 'study' }])).toBe(
      'distraction'
    )
  })

  it('a custom rule never makes JARVIS or OpenPets sampled', () => {
    expect(
      classifyWindow({ app: 'UPSC JARVIS' }, [{ app: 'UPSC JARVIS', category: 'study' }])
    ).toBeNull()
    expect(classifyWindow({ app: 'openpets' }, [{ app: 'openpets', category: 'study' }])).toBeNull()
  })
})

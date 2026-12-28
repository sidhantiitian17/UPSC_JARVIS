import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'

// Windows checks files out with CRLF.
const css = readFileSync(resolve(__dirname, '../assets/agent-chat.css'), 'utf-8').replace(
  /\r\n/g,
  '\n'
)

function block(selector: string): string {
  const start = css.indexOf(selector)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  return css.slice(start, css.indexOf('}', start))
}

describe('the academy photo behind the Agent chat', () => {
  it('fills the whole page in Kaanch, over the band rules in looks.css', () => {
    // looks.css puts the Kaanch photo in a masked band with a fixed aspect ratio and a
    // higher-specificity selector; the chat rule must undo every one of those, or flat
    // sky and ground stay above and below the picture.
    const kaanch = block(
      ":root[data-look='kaanch'][data-pictures~='kaanch'] .look-backdrop[data-on='chat'] .look-photo"
    )
    expect(kaanch).toContain('inset: 0')
    expect(kaanch).toContain('width: auto')
    expect(kaanch).toContain('height: auto')
    expect(kaanch).toContain('aspect-ratio: auto')
    expect(kaanch).toContain('mask: none')
    expect(kaanch).toContain('/ cover')
  })

  it('keeps the veil strong enough for small muted words on a bright photo', () => {
    // Measured on the running app before this: Graphite "Answered by…" was 2.5 to 1.
    // The top of each veil is the weakest point, so it is the one pinned here.
    expect(
      block(":root[data-pictures~='graphite']:not([data-look='kaanch']) [data-on='chat']")
    ).toContain('rgb(29 30 33 / 0.72)')
    expect(block(":root[data-pictures~='graphite'][data-look='black'] [data-on='chat']")).toContain(
      'rgb(0 0 0 / 0.72)'
    )
    expect(css).toContain('rgb(232 241 248 / 0.68)')
  })

  it('lightens muted words on the chat page in the dark looks, darkens them in Kaanch', () => {
    expect(css).toContain('--app-muted: #d3d8df')
    expect(css).toContain('--app-muted: #bcc2ca')
    expect(css).toContain('--app-muted: #18303f')
  })

  it('gives starter buttons and step rows glass and a visible edge on the photo', () => {
    expect(css).toMatch(/\.chat-steps \{[\s\S]*?> li \{[^}]*background: var\(--glass\)/)
    expect(css).toMatch(/\.chat-starters \{[\s\S]*?button \{[^}]*background: var\(--glass\)/)
  })
})

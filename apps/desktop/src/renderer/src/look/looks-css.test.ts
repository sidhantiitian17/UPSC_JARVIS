import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, expect, it } from 'vitest'

// Windows checks files out with CRLF.
const css = readFileSync(resolve(__dirname, '../assets/looks.css'), 'utf-8').replace(/\r\n/g, '\n')

describe('Kaanch rules a jsdom render cannot show', () => {
  it('drops the menu blur in narrow windows, so the hover names are not clipped', () => {
    const narrow = css.slice(
      css.lastIndexOf('@media (width < 1200px)'),
      css.indexOf('@media (prefers-reduced-transparency')
    )
    expect(narrow).toMatch(/\.shell-nav-rail \{[^}]*backdrop-filter: none/)
  })

  it('ends the dark academy photo above the first row of the page, which starts under the band', () => {
    // The photo is the band plus 96px tall. The page's text starts 32px or more below the band's height.
    const dark = css.slice(css.indexOf("[data-pictures~='graphite'] [data-on='work'] .look-photo {"))
    expect(dark.slice(0, dark.indexOf('}'))).toContain(
      'mask: linear-gradient(#000 40%, transparent calc(100% - 64px));'
    )
  })

  it('grows the sky under the white Today header with the first steps, with or without pictures', () => {
    const start = css.indexOf('  .look-backdrop {\n    background: linear-gradient(')
    const plain = css.slice(start, css.indexOf("&[data-pictures~='kaanch'] .look-backdrop"))
    expect(plain.match(/\+ var\(--sky, 0px\)/g)).toHaveLength(3)
  })
})

import {
  redirectPage,
  searchPage,
  searchUrl,
  watchId,
  watchUrl,
  stopAutoplay,
  resultScript,
  lengthScript
} from './media-page'
import { expect, expectTypeOf, it } from 'vitest'
import type { PlayerApi, PlayerState, PlayerResult } from '@jarvis/shared'

it('shares typed bot and desktop commands', () => {
  expectTypeOf<PlayerApi['search']>().returns.toEqualTypeOf<Promise<PlayerResult[]>>()
  expectTypeOf<
    PlayerApi['open' | 'play' | 'pause' | 'next' | 'nowPlaying']
  >().returns.toEqualTypeOf<Promise<PlayerState | null>>()
})

it('confines playback to a canonical watch page on the chosen service', () => {
  expect(watchUrl('music', 'abcdefghijk')).toBe('https://music.youtube.com/watch?v=abcdefghijk')
  expect(() => watchUrl('music', '../shorts/x')).toThrow()
  expect(() => watchUrl('evil' as never, 'abcdefghijk')).toThrow()
  expect(watchId('music', 'https://www.youtube.com/watch?v=abcdefghijk')).toBe('')
  expect(watchId('music', 'https://music.youtube.com/shorts/abcdefghijk')).toBe('')
  expect(watchId('youtube', watchUrl('youtube', 'abcdefghijk'))).toBe('abcdefghijk')
})
it('encodes searches and extracts only unique watch results, not Shorts or external links', () => {
  expect(searchUrl('youtube', 'A & B')).toBe(
    'https://www.youtube.com/results?search_query=A%20%26%20B'
  )
  expect(searchUrl('music', 'A & B')).toBe('https://music.youtube.com/search?q=A%20%26%20B')
  expect(() => searchUrl('music', '  ')).toThrow()
  document.body.innerHTML =
    '<ytmusic-responsive-list-item-renderer>' +
    [
      '/watch?v=abcdefghijk',
      '/shorts/abcdefghijk',
      '/watch?v=abcdefghijk',
      'https://example.com/watch?v=12345678901'
    ]
      .map((path) => '<a href="' + path + '">Song</a>')
      .join('') +
    '</ytmusic-responsive-list-item-renderer>'
  expect(
    new Function('document', 'location', 'return ' + resultScript(false))(document, {
      origin: 'https://music.youtube.com'
    })
  ).toEqual([{ videoId: 'abcdefghijk', title: 'Song' }])
})

it('only includes Shorts after opt-in and uses watch IDs for lecture checks', () => {
  document.body.innerHTML = '<a href="/shorts/abcdefghijk" title="Practice"></a>'
  const run = (enabled: boolean): unknown =>
    new Function('document', 'location', 'return ' + resultScript(enabled))(document, {
      origin: 'https://www.youtube.com'
    })
  expect(run(false)).toEqual([])
  expect(run(true)).toEqual([{ videoId: 'abcdefghijk', title: 'Practice' }])
})

it('intercepts lecture end before page autoplay handlers', () => {
  const video = document.createElement('video')
  document.body.append(video)
  let advanced = false
  video.addEventListener('ended', () => {
    advanced = true
  })
  new Function(stopAutoplay)()
  video.dispatchEvent(new Event('ended'))
  expect(advanced).toBe(false)
})

it('reads the length of the chosen video only, and says nothing when unsure', () => {
  const read = (html: string): unknown => {
    document.body.innerHTML = html
    return new Function('document', 'return ' + lengthScript('abcdefghijk'))(document)
  }
  const details = (id: string, title: string, seconds: string): string =>
    `<script type="x">var ytInitialPlayerResponse = {"videoDetails":{"videoId":"${id}","title":${JSON.stringify(title)},"lengthSeconds":"${seconds}","shortDescription":"A \\"quote\\" #short"}}</script>`
  expect(read(details('abcdefghijk', 'Say "hi"', '59'))).toEqual({
    seconds: 59,
    text: 'Say \\"hi\\" A \\"quote\\" #short'
  })
  expect(read(details('otherother1', 'Long', '4000'))).toBeNull()
  expect(
    read(
      '<div><meta itemprop="identifier" content="abcdefghijk"><meta itemprop="name" content="Rights">' +
        '<meta itemprop="description" content="Polity"><meta itemprop="duration" content="PT42M10S"></div>'
    )
  ).toEqual({ seconds: 2530, text: 'Rights Polity' })
  expect(read('<meta itemprop="duration" content="PT42M10S">')).toBeNull()
  expect(
    read(
      '<meta itemprop="identifier" content="abcdefghijk"><meta itemprop="duration" content="soon">'
    )
  ).toBeNull()
  expect(read('')).toBeNull()
})

it('accepts the same video on YouTube redirect hosts, and its rewritten search page', () => {
  expect(watchId('youtube', 'https://m.youtube.com/watch?v=abcdefghijk&t=5')).toBe('abcdefghijk')
  expect(watchId('youtube', 'https://youtube.com/watch?v=abcdefghijk')).toBe('abcdefghijk')
  expect(watchId('youtube', 'https://example.com/watch?v=abcdefghijk')).toBe('')
  expect(redirectPage('youtube', 'https://consent.youtube.com/m?continue=x')).toBe(true)
  expect(redirectPage('youtube', 'https://example.com/')).toBe(false)
  expect(
    searchPage(
      'youtube',
      'https://www.youtube.com/results?sp=EgIQAQ%3D%3D&search_query=polity+upsc',
      'polity upsc'
    )
  ).toBe(true)
  expect(
    searchPage('youtube', 'https://www.youtube.com/results?search_query=other', 'polity')
  ).toBe(false)
})

it('reads channel and duration off a results page for the feed grid', () => {
  document.body.innerHTML =
    '<ytd-video-renderer><a id="video-title" href="/watch?v=abcdefghijk" title="Polity UPSC lecture"></a>' +
    '<div id="channel-name"><a href="/@study">Study Channel</a></div>' +
    '<ytd-thumbnail-overlay-time-status-renderer>42:10</ytd-thumbnail-overlay-time-status-renderer></ytd-video-renderer>'
  expect(
    new Function('document', 'location', 'return ' + resultScript(false))(document, {
      origin: 'https://www.youtube.com'
    })
  ).toEqual([
    {
      videoId: 'abcdefghijk',
      title: 'Polity UPSC lecture',
      channel: 'Study Channel',
      duration: '42:10'
    }
  ])
})

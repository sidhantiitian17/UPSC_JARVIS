import type { PlayerSource } from '@jarvis/shared'

function origin(source: PlayerSource): string {
  if (source === 'music') return 'https://music.youtube.com'
  if (source === 'youtube') return 'https://www.youtube.com'
  throw Error('Unknown player')
}

export function searchUrl(source: PlayerSource, query: string): string {
  if (typeof query !== 'string' || !query.trim() || query.length > 200)
    throw Error('Invalid search')
  return (
    origin(source) +
    (source === 'music' ? '/search?q=' : '/results?search_query=') +
    encodeURIComponent(query.trim())
  )
}

export function watchUrl(source: PlayerSource, id: string): string {
  if (typeof id !== 'string' || !/^[-_a-zA-Z0-9]{11}$/.test(id)) throw Error('Invalid video ID')
  return origin(source) + '/watch?v=' + id
}

const YOUTUBE_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com'
])

export function watchId(source: PlayerSource, value: string): string {
  if (!URL.canParse(value)) return ''
  const url = new URL(value)
  const id = url.searchParams.get('v') ?? ''
  // YouTube redirects the watch address between its own hosts (www, m, bare).
  // That is still the same chosen video; music stays on its own host only.
  const host = source === 'music' ? url.origin === origin(source) : YOUTUBE_HOSTS.has(url.hostname)
  return host &&
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    url.pathname === '/watch' &&
    /^[-_a-zA-Z0-9]{11}$/.test(id)
    ? id
    : ''
}

/**
 * Where a server redirect may land while a chosen video or search loads.
 * Blocking one of these aborts the whole load (Electron reports ERR_FAILED),
 * so redirects inside YouTube's own hosts are let through and the page that
 * actually arrives is judged afterwards: a different video never plays.
 */
export function redirectPage(source: PlayerSource, value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
  if (source === 'music') return url.origin === origin(source)
  return YOUTUBE_HOSTS.has(url.hostname) || url.hostname === 'consent.youtube.com'
}

/** The results page for this search, however YouTube rewrites its address on the way in. */
export function searchPage(source: PlayerSource, value: string, query: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  const host = source === 'music' ? url.origin === origin(source) : YOUTUBE_HOSTS.has(url.hostname)
  const asked = url.searchParams.get(source === 'music' ? 'q' : 'search_query')
  return (
    host &&
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    url.pathname === (source === 'music' ? '/search' : '/results') &&
    asked === query.trim()
  )
}

export const stopAutoplay = `window.addEventListener('ended', e => {
 if(e.target instanceof HTMLVideoElement && !document.querySelector('.ad-showing')) {
   e.stopImmediatePropagation()
 }
}, true)`

/** What the page itself says about this one video, or null while that is missing or about another video. */
export function lengthScript(id: string): string {
  return String.raw`(()=>{
 const id=${JSON.stringify(id)}
 for(const s of document.scripts){
   const at=s.textContent.indexOf('"videoDetails":{"videoId":"'+id+'"')
   if(at<0)continue
   const own=s.textContent.slice(at,at+20000)
   const value=name=>own.match(new RegExp('"'+name+'":"((?:[^"\\\\]|\\\\.)*)'))?.[1]??''
   const seconds=value('lengthSeconds')
   if(/^\d{1,6}$/.test(seconds))return {seconds:Number(seconds),text:value('title')+' '+value('shortDescription')}
 }
 const meta=name=>document.querySelector('meta[itemprop="'+name+'"]')?.content??''
 const time=meta('duration').match(/^PT(?:(\d{1,3})H)?(?:(\d{1,4})M)?(?:(\d{1,5})S)?$/)
 if(!time||![meta('identifier'),meta('videoId')].includes(id))return null
 return {seconds:(time[1]||0)*3600+(time[2]||0)*60+Number(time[3]||0),text:meta('name')+' '+meta('description')}
})()`
}

/** YouTube allows Shorts of up to three minutes. The feed in the sidecar uses the same limit. */
export function clearlyNotShort(page: { seconds: number; text: string }): boolean {
  return (
    Number.isInteger(page.seconds) && page.seconds > 180 && !/#shorts?\b/i.test(String(page.text))
  )
}

export function resultScript(shorts: boolean): string {
  return `(()=>{
 const found=new Map()
 for(const a of document.querySelectorAll('ytd-video-renderer a#video-title, ytmusic-responsive-list-item-renderer a, ytmusic-card-shelf-renderer a${shorts ? ', a[href^="/shorts/"]' : ''}')){
   const href=a.getAttribute('href')
   if(!href||!URL.canParse(href,location.origin))continue
   const url=new URL(href,location.origin)
   const short=${shorts} && url.pathname.startsWith('/shorts/')
   const videoId=short?url.pathname.split('/')[2]:url.searchParams.get('v')
   const title=(a.getAttribute('title')||a.getAttribute('aria-label')||a.textContent||'').trim().slice(0,200)
   const box=a.closest('ytd-video-renderer, ytmusic-responsive-list-item-renderer, ytmusic-card-shelf-renderer')
   const channel=(box?.querySelector('#channel-name a, ytd-channel-name a, .ytd-channel-name a, [class*="channel"] a')?.textContent||'').trim().slice(0,120)
   const duration=(box?.querySelector('ytd-thumbnail-overlay-time-status-renderer, .ytp-time-duration, [class*="time-status"]')?.textContent||'').trim().match(/\\d{1,2}:\\d{2}(?::\\d{2})?/)?.[0]||''
   if((url.origin===location.origin||['www.youtube.com','youtube.com','m.youtube.com'].includes(url.hostname)) && (short||url.pathname==='/watch') && videoId && /^[-_a-zA-Z0-9]{11}$/.test(videoId) && title && !found.has(videoId))found.set(videoId,{videoId,title,...(channel?{channel}:{}),...(duration?{duration}:{})})
   if(found.size===12)break
 }
 return [...found.values()]
})()`
}

export const commands = {
  play: `(async()=>{const v=document.querySelector('video,audio');if(!v)throw Error('Not ready');await v.play()})()`,
  pause: `document.querySelector('video,audio')?.pause()`,
  next: `(()=>{const b=document.querySelector('ytmusic-player-bar .next-button, .ytp-next-button, .next-button'); if(!b||b.disabled||b.getAttribute('aria-disabled')==='true')throw Error('No next track'); b.click()})()`,
  state: `(()=>{const v=document.querySelector('video,audio');return {playing:!!v&&!v.paused&&!v.ended,title:(document.querySelector('ytmusic-player-bar .title')?.textContent||document.title).trim().slice(0,200)}})()`
}

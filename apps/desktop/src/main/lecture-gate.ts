import { stopAutoplay, watchUrl } from './media-page'
import { mayPlay, readLength } from './shorts-check'
import { captureReply } from './web-assist'
import type { BrowserWindow, WebContentsView } from 'electron'
import type { LecturePage } from '@jarvis/shared'
import type { ExtensionContext } from './extensions'

function videoId(value: string): string {
  if (!URL.canParse(value)) return ''
  const url = new URL(value)
  if (!/(^|\.)youtube(?:-nocookie)?\.com\.?$/.test(url.hostname)) return ''
  const id =
    url.pathname === '/watch'
      ? url.searchParams.get('v')
      : url.pathname.match(/^\/(?:embed|live|v|shorts)\/([^/]+)/)?.[1]
  return id && /^[\w-]{11}$/.test(id) ? id : ''
}

const mayBeShort = 'This may be a Short, which your setting keeps out'

// Only read the guest DOM in a separate JS world. No bridge or app data enters it.
const metadata = `(()=>{
 const q=s=>document.querySelector(s)
 const owner=q('#owner a[href^="/@"], #owner a[href^="/channel/"], ytm-slim-owner-renderer a')
 const channel=owner?.pathname.split('/').filter(Boolean).at(-1)||q('meta[itemprop="channelId"]')?.content||''
 const list=new URL(location.href).searchParams.get('list')
 const selected=q('ytd-playlist-panel-video-renderer[selected] a')
 const member=selected && new URL(selected.href)
 const playlist=list && member && member.searchParams.get('list')===list && member.searchParams.get('v')===new URL(location.href).searchParams.get('v')?list:''
 const v=q('video')
 if(v && globalThis.locked)v.pause()
 const transcript=globalThis.locked?'':Array.from(document.querySelectorAll('ytd-transcript-segment-renderer, transcript-segment-view-model, .ytp-caption-segment')).map(e=>e.innerText).join(' ').slice(0,9000)
 const at=v && Number.isFinite(v.currentTime) && !q('.ad-showing')?v.currentTime:null
 const playing=at!==null&&!v.paused&&!v.seeking&&!v.ended&&v.readyState>=3
 return {at,playing,transcript,channel,playlist,title:document.title.slice(0,300),description:(q('meta[name="description"]')?.content||'').slice(0,2000)}
})()`

export class LectureGate {
  private id = ''
  private epoch = 0
  private unlocked = false
  private fits = true
  private held?: object
  get locked(): boolean {
    return !this.unlocked || !!this.held
  }
  constructor(
    private view: WebContentsView,
    /** Whether a Short may play here now. Asked at approval, never remembered. */
    private shortsOn: () => boolean
  ) {
    const page = view.webContents
    const lock = (url: string, force = false): void => {
      const id = videoId(url)
      if (!force && this.id === id) return
      this.epoch++
      this.id = id
      this.unlocked = false
      this.held = undefined
      this.sync()
    }
    page.on('did-start-navigation', (event) => {
      if (event.isMainFrame) lock(event.url, !event.isSameDocument)
    })
    page.on('will-redirect', (event) => {
      if (event.isMainFrame) lock(event.url)
    })
    page.on('did-navigate', (_event, url) => lock(url))
    page.on('dom-ready', () => this.guard())
    page.on('did-navigate-in-page', (_event, url, main) => {
      if (!main) return
      lock(url)
      this.guard()
    })
  }
  capture(): Promise<string> {
    return captureReply(this.view.webContents)
  }
  /**
   * The owner clicked this video in the app's own feed or search. That click is
   * their approval, the same approval the lecture desk button gives, so the
   * video plays at once. The caller has already held the Shorts setting, and
   * the approval still dies with the video like any other.
   */
  unlock(): void {
    if (!this.id || this.view.webContents.isDestroyed()) return
    this.unlocked = true
    this.guard()
    this.sync()
  }
  private guard(): void {
    if (!this.id) return
    void this.read(
      `globalThis.locked=${!this.unlocked};
 if(!globalThis.guarding){
 globalThis.guarding=true;
 ${stopAutoplay};
 document.addEventListener('play',e=>{if(globalThis.locked)e.target.pause()},true)
 }
 if(globalThis.locked)document.querySelector('video')?.pause()`
    ).catch(() => {})
  }
  private read<T>(code: string): Promise<T> {
    return this.view.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code }])
  }
  sync(fits = this.fits): void {
    this.fits = fits
    const blocked = !!this.id && this.locked
    this.view.setVisible(fits && !blocked)
    this.view.webContents.setAudioMuted(blocked)
  }
  /** Hides and silences the video until `check` says it may stay. An approval is kept, not given. */
  async hold(check: () => Promise<boolean>): Promise<boolean> {
    const held = (this.held = {})
    this.sync()
    const stays = await check()
    if (stays && this.held === held) {
      this.held = undefined
      this.sync()
    }
    return stays
  }
  /** An approved video waits, hidden and silent, until the new setting lets it in again. */
  async shortsOff(): Promise<boolean> {
    const page = this.view.webContents
    const id = this.id
    // A locked video does not play, and checking it asks the setting again.
    if (!id || !this.unlocked) return true
    const same = (): boolean => this.id === id && !page.isDestroyed()
    return this.hold(async () => (await mayPlay(page, id, this.shortsOn, same)) || !same())
  }
  async snapshot(): Promise<LecturePage | null> {
    const epoch = this.epoch
    if (
      !this.id ||
      this.view.webContents.isDestroyed() ||
      videoId(this.view.webContents.getURL()) !== this.id
    )
      return null
    const data = await this.read<Omit<LecturePage, 'id' | 'unlocked'>>(metadata)
    return epoch === this.epoch ? { ...data, id: this.id, unlocked: !this.locked } : null
  }
  /**
   * Whether the newest Shorts setting lets this page's video in. YouTube changes video without a
   * page load and then still describes the one before, so such a page is loaded once in full.
   */
  private async allowed(): Promise<boolean> {
    const page = this.view.webContents
    const id = this.id
    if (!id || this.shortsOn()) return true
    if (!(await readLength(page, id))) {
      const url = new URL(watchUrl('youtube', id))
      for (const [name, value] of new URL(page.getURL()).searchParams)
        if (name === 'list' || name === 't') url.searchParams.set(name, value)
      await page.loadURL(url.href)
    }
    return mayPlay(page, id, this.shortsOn, () => this.id === id && !page.isDestroyed())
  }
  /**
   * The owner approves this one video themselves, with no Study AI involved: a motivation
   * video, or any lecture while no AI is set up. The Shorts setting still holds, and the
   * approval dies with the video, exactly like an AI approval.
   */
  async approve(): Promise<string> {
    if (this.view.webContents.isDestroyed() || !this.id) return 'Page changed'
    if (!(await this.allowed().catch(() => false))) return mayBeShort
    const epoch = this.epoch
    const page = this.view.webContents
    const same = (): boolean => epoch === this.epoch && !page.isDestroyed()
    const stays = same() && (await mayPlay(page, this.id, this.shortsOn, same).catch(() => false))
    if (!same()) return 'Page changed'
    if (!stays) return mayBeShort
    this.unlocked = true
    this.guard()
    this.sync()
    return 'Approved by you'
  }
  async check(api: ExtensionContext['api']): Promise<string> {
    if (this.view.webContents.isDestroyed()) return 'Page changed'
    if (!(await this.allowed().catch(() => false))) return mayBeShort
    const epoch = this.epoch
    const data = await this.snapshot()
    if (!data) return 'Page changed'
    const { channel, playlist, title, description } = data
    const result = await api({
      method: 'POST',
      path: '/lectures/check',
      body: { channel, playlist, title, description }
    })
    if (result.status === 403) return 'Allow this source first'
    if (result.status !== 200) return 'Check unavailable. Review Study AI settings.'
    if (result.body !== true) return 'Not relevant to UPSC'
    // The setting may have changed while the answer was on its way.
    const page = this.view.webContents
    const same = (): boolean => epoch === this.epoch && !page.isDestroyed()
    const stays = same() && (await mayPlay(page, data.id, this.shortsOn, same).catch(() => false))
    if (!same()) return 'Page changed'
    if (!stays) return mayBeShort
    this.unlocked = true
    this.guard()
    this.sync()
    return 'Approved'
  }
}

export const gates = new WeakMap<BrowserWindow, LectureGate>()

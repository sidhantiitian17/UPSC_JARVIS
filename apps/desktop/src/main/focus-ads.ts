import { FiltersEngine, Request } from '@ghostery/adblocker'

// Electron keeps only the last onBeforeRequest listener. Match network rules
// inside our existing guard, without a third-party guest preload or scriptlets.
export function adFilter(): (details: Electron.OnBeforeRequestListenerDetails) => boolean {
  const offline = FiltersEngine.parse(`
||doubleclick.net^
||googlesyndication.com^
||googleadservices.com^
||amazon-adsystem.com^
||adnxs.com^
||ads.youtube.com^
||youtube.com/pagead/
||youtube.com/api/stats/ads
`)
  let engine = offline
  const signal = AbortSignal.timeout(10000)
  void FiltersEngine.fromPrebuiltAdsOnly((url) => fetch(url, { signal }))
    .then((fresh) => {
      engine = fresh
    })
    .catch(() => {
      /* Keep local rules when offline. */
    })
  return ({ url, referrer, resourceType }) => {
    const request = Request.fromRawDetails({ url, sourceUrl: referrer, type: resourceType })
    return engine.match(request).match
  }
}

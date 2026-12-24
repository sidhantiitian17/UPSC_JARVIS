/** The sidecar accepts only literal loopback addresses, but routers usually print "localhost". */
export const literalLoopback = (url: string): string =>
  url.trim().replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, '$1127.0.0.1')

/* eslint-disable @typescript-eslint/explicit-function-return-type -- shipped as plain text into the sandboxed frame */
/* global __LINES__ */
// Runs before mod code, in the same script, inside a sandboxed frame with its own strict CSP.
// It is a convenience layer, not the security boundary: the frame has no token, no bridge and no
// network, and the app checks every request again on its side.
;(() => {
  // CSP does not cover WebRTC, so take it away in every realm that can run mod code: the CSP allows
  // only this one script file, and this always runs first in it.
  for (const name of [
    'RTCPeerConnection',
    'webkitRTCPeerConnection',
    'RTCDataChannel',
    'RTCIceTransport',
    'WebTransport'
  ]) {
    try {
      delete window[name]
      Object.defineProperty(window, name, { value: undefined })
    } catch {
      /* already gone */
    }
  }

  const host = window.parent
  const send = host.postMessage.bind(host)
  const post = (message) => send({ jarvisMod: 1, ...message }, '*')
  const waiting = new Map()
  const listeners = { command: [], storage: [], theme: [] }
  const startFns = []
  let info = null
  let nextId = 1

  // __LINES__ is replaced by the number of lines before the mod's own first line.
  const describe = (error) => {
    const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    const at = /mod\.js:(\d+):\d+/.exec(error?.stack ?? '')
    const line = at ? Number(at[1]) - __LINES__ : 0
    return (line > 0 ? `${text} (line ${line})` : text).slice(0, 500)
  }
  const report = (error) => post({ type: 'error', message: describe(error) })
  const guard = async (fn, value) => {
    try {
      await fn(value)
      return true
    } catch (error) {
      report(error)
      return false
    }
  }
  window.addEventListener('error', (event) => {
    report(event.error ?? event.message)
    event.preventDefault()
  })
  window.addEventListener('unhandledrejection', (event) => {
    report(event.reason)
    event.preventDefault()
  })

  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      waiting.set(id, { resolve, reject })
      post({ type: 'call', id, method, params })
    })

  const applyTheme = (theme) => {
    for (const [name, value] of Object.entries(theme ?? {}))
      document.documentElement.style.setProperty(`--${name}`, value)
  }

  const begin = async () => {
    for (const fn of startFns) if (!(await guard(fn, info))) return
    post({ type: 'ready' })
  }

  window.addEventListener('message', (event) => {
    if (event.source !== host || !event.data || event.data.jarvisHost !== 1) return
    const message = event.data
    if (message.type === 'ping') post({ type: 'pong' })
    else if (message.type === 'init' && !info) {
      info = Object.freeze({
        id: message.id,
        version: message.version,
        slot: message.slot,
        capabilities: Object.freeze([...message.capabilities])
      })
      applyTheme(message.theme)
      void begin()
    } else if (message.type === 'result') {
      const pending = waiting.get(message.id)
      waiting.delete(message.id)
      if (!pending) return
      if (message.ok) pending.resolve(message.value)
      else pending.reject(Object.assign(new Error(message.error), { code: message.code }))
    } else if (message.type === 'event' && listeners[message.name]) {
      if (message.name === 'theme') applyTheme(message.detail)
      for (const fn of listeners[message.name]) void guard(fn, message.detail)
    }
  })

  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag)
    for (const [name, value] of Object.entries(props))
      if (name.startsWith('on') && typeof value === 'function')
        node.addEventListener(name.slice(2), (event) => void guard(value, event))
      else if (name in node) node[name] = value
      else node.setAttribute(name, value)
    node.append(...children.flat())
    return node
  }

  const api = Object.freeze({
    start: (fn) => void startFns.push(fn),
    on: (name, fn) => {
      if (!listeners[name]) throw new Error(`Unknown event "${name}"`)
      listeners[name].push(fn)
    },
    el,
    mount: (...nodes) => document.body.replaceChildren(...nodes),
    study: Object.freeze({
      today: () => call('study.today'),
      plan: () => call('study.plan'),
      progress: () => call('study.progress')
    }),
    timer: () => call('timer.read'),
    navigate: (screen) => call('navigate', { screen }),
    toast: (text) => call('toast', { text: String(text) }),
    storage: Object.freeze({
      get: (key) => call('storage.get', { key }),
      set: (key, value) => call('storage.set', { key, value }),
      remove: (key) => call('storage.set', { key, value: null })
    })
  })
  Object.defineProperty(window, 'jarvis', { value: api })
  // Set by the served file when the mod does not even compile.
  Object.defineProperty(window, '__modFailed', {
    value: (message) => post({ type: 'error', message, fatal: true })
  })
  // Ask for our slot only after the mod's own code below has registered its callbacks.
  Object.defineProperty(window, '__modLoaded', { value: () => post({ type: 'hello' }) })
  Object.defineProperty(window, '__modThrew', {
    value: (error) => post({ type: 'error', message: describe(error), fatal: true })
  })
})()

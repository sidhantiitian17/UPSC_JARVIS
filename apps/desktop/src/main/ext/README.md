# Main-process extensions

Add `ext/<feature>.ts` (kebab-case) here. Do not edit `main/index.ts`.

```ts
import type { MainExtension } from '../extensions'

const start: MainExtension = ({ handle, send, grant, api }) => {
  handle('status', (window, name) => ...) // channel ext:<feature>:status
}
export default start
```

- `handle` runs only for the main frame of the app's own page. Arguments are untrusted: check them.
- `send(window, verb, payload)` reaches the renderer through `on` in `preload/ext/<feature>.ts`.
- `grant(window, 'microphone' | 'camera', active)` allows that one permission in that focused window while
  `active()` is true. It ends on reload, and when the returned function is called. Everything else stays denied.
- `api` calls the sidecar. It answers 503 while the sidecar is not ready.
- Types shared with the renderer go in `packages/shared/src/ipc-ext/<feature>.ts`.
- If `start` throws, its channels and grants are removed and the rest of the app carries on.

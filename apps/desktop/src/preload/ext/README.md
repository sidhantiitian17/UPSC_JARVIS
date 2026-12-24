# Preload extensions

Add `ext/<feature>.ts` (kebab-case, the same name as its main-process file). Do not edit `preload/index.ts`.

```ts
import type { FocusBrowserApi } from '@jarvis/shared/src/ipc-ext/focus-browser'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<FocusBrowserApi> = ({ invoke, on }) => ({
  open: (url) => invoke('open', url) as Promise<boolean>
})
export default build
```

- Return named functions only. They appear as `window.jarvis.ext?.['focus-browser']?.open`.
- `invoke` and `on` reach only this feature's own `ext:<feature>:<verb>` channels. Never import `ipcRenderer`.

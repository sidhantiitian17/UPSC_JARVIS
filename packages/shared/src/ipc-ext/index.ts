/**
 * Functions that `preload/ext/<feature>.ts` exposes as `window.jarvis.ext['<feature>']`.
 * A feature adds its types in its own file here, by declaration merging:
 *
 *   // ipc-ext/focus-browser.ts
 *   export type FocusBrowserApi = { open: (url: string) => Promise<boolean> }
 *   declare module './index' {
 *     interface IpcExtensions {
 *       'focus-browser': FocusBrowserApi
 *     }
 *   }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface IpcExtensions {}

const NAME = /^[a-z][a-z0-9-]*$/;

/** The feature an extension file belongs to: its kebab-case file name. */
export function extFeature(path: string): string {
  const feature = (path.split("/").pop() ?? "").replace(/\.ts$/, "");
  if (!NAME.test(feature))
    throw new Error(`Extension file ${path} needs a kebab-case name`);
  return feature;
}

/** The only channel form an extension can use. */
export function extChannel(feature: string, verb: string): string {
  if (!NAME.test(feature) || !NAME.test(verb))
    throw new Error(
      `Extension channel ext:${feature}:${verb} needs kebab-case names`,
    );
  return `ext:${feature}:${verb}`;
}

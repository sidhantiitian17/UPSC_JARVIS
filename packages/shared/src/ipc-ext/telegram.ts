export type TelegramStep = { ok: true } | { ok: false; message: string };

/**
 * Sign-in runs through the main process: it encrypts the session with the operating system and never
 * gives it to the page.
 */
export type TelegramApi = {
  start: (phone: string) => Promise<TelegramStep>;
  code: (code: string) => Promise<TelegramStep>;
  password: (password: string) => Promise<TelegramStep>;
  /** Drops a sign-in that is not finished. */
  cancel: () => Promise<TelegramStep>;
  /** `ended`: Telegram ended the session too. This PC forgets it in every case. */
  logout: () => Promise<{ ended: boolean }>;
};

declare module "./index" {
  interface IpcExtensions {
    telegram: TelegramApi;
  }
}

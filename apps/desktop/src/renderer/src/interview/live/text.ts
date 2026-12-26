import type { components } from '@jarvis/shared'

type Schemas = components['schemas']
export type End = NonNullable<Schemas['LiveInterviewEvents']['ended']>
type Settings = Schemas['LiveInterviewSettings-Output']

/** Why an interview ended by itself. A plain stop needs no words. */
export const ENDED: Record<Exclude<End, 'stopped'>, string> = {
  screen_closed: 'It ended because this screen was left or hidden.',
  silence: 'It ended because no one spoke for a minute.',
  time_up: 'The time you chose is over.',
  off: 'It ended because AI is switched off in Settings.',
  offline: 'It ended because the offline switch is on.',
  consent: 'It ended because you turned live interview off.',
  no_key: 'It ended because the Gemini key was removed.',
  daily_limit: 'The daily limit you set for Gemini is reached.',
  refused:
    'Google refused the connection. Check that the Gemini key is right and works for Gemini Live in your country.',
  limit: 'Google says the free or paid limit of this key is used up for now. Try again later.',
  network: 'The connection to Google was lost.',
  unexpected: 'Something unexpected came back from Google, so the interview was closed.'
}
export const LANGUAGES: Record<Settings['language'], string> = {
  follow: 'Follow the language I speak',
  english: 'English',
  hindi: 'Hindi',
  hinglish: 'Hinglish'
}
export const STYLES: Record<Schemas['LiveInterviewStart']['style'], string> = {
  board: 'Formal board',
  friendly: 'Friendly',
  stern: 'Stern'
}
export const PAUSES: Record<Settings['pause_ms'], string> = {
  800: 'Short pause (0.8 s)',
  1500: 'Normal pause (1.5 s)',
  2500: 'Long pause (2.5 s)'
}
export const MINUTES: Settings['minutes'][] = [10, 20, 30]

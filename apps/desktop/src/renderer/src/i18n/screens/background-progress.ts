import type { ScreenCatalogue } from './types'

export const BACKGROUND_PROGRESS_EN = {
  regionLabel: 'Background tasks',
  keepOpen: 'Keep laptop on and the app open.',
  closeStops: 'Closing the app stops this task.',
  closeResumes: 'Resumes after reopening the app.',
  etaUnknown: 'Time left not known yet',
  etaLonger: 'Taking longer than expected',
  etaAboutSeconds: 'About {value} sec left',
  etaAboutMinutes: 'About {value} min left',
  stateCompleted: 'Completed',
  stateFailed: 'Failed',
  stateCanceled: 'Canceled',
  cancel: 'Cancel',
  cancelAria: 'Cancel {title}',
  dismiss: 'Dismiss',
  dismissAria: 'Dismiss {title}',
  progressKnown: '{current} of {total} {unit} ({pct}%)',
  progressUnknown: '{current} {unit}',
  progressStep: 'Step {current}',
  unitPages: 'pages',
  unitFiles: 'files',
  unitMb: 'MB',
  unitSteps: 'steps',
  announceCompleted: '{title}: completed',
  announceFailed: '{title}: failed',
  announceCanceled: '{title}: canceled'
} as const

export type BackgroundProgressKey = keyof typeof BACKGROUND_PROGRESS_EN

const hi: Record<BackgroundProgressKey, string> = {
  regionLabel: 'पृष्ठभूमि के काम',
  keepOpen: 'लैपटॉप चालू और ऐप खुला रखें।',
  closeStops: 'ऐप बंद करने से यह काम रुक जाएगा।',
  closeResumes: 'ऐप फिर खोलने पर काम आगे चलेगा।',
  etaUnknown: 'बचा समय अभी पता नहीं',
  etaLonger: 'उम्मीद से ज्यादा समय लग रहा है',
  etaAboutSeconds: 'लगभग {value} सेकंड बाकी',
  etaAboutMinutes: 'लगभग {value} मिनट बाकी',
  stateCompleted: 'पूरा हुआ',
  stateFailed: 'असफल',
  stateCanceled: 'रद्द हुआ',
  cancel: 'रद्द करें',
  cancelAria: '{title} रद्द करें',
  dismiss: 'हटाएँ',
  dismissAria: '{title} हटाएँ',
  progressKnown: '{total} में से {current} {unit} ({pct}%)',
  progressUnknown: '{current} {unit}',
  progressStep: 'चरण {current}',
  unitPages: 'पृष्ठ',
  unitFiles: 'फ़ाइलें',
  unitMb: 'MB',
  unitSteps: 'चरण',
  announceCompleted: '{title}: पूरा हुआ',
  announceFailed: '{title}: असफल',
  announceCanceled: '{title}: रद्द हुआ'
}

export const BACKGROUND_PROGRESS_MESSAGES: ScreenCatalogue<BackgroundProgressKey> = {
  en: BACKGROUND_PROGRESS_EN,
  hi
}

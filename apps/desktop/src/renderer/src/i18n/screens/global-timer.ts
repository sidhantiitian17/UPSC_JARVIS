import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  panelError: 'The “{label}” panel could not load. The rest of this screen still works.',
  screenError: 'The “{label}” screen hit an unexpected error. The rest of the app still works.',
  retry: 'Try again',
  offline: 'Offline.',
  offlineBody:
    'Only this computer is used: a local model may still answer, but online AI, speech, news checks, lecture search and downloads are stopped.',
  unknown: 'Connection status unknown.',
  unknownBody:
    'Could not check whether offline mode is on, so do not assume online AI and downloads are stopped.',
  settings: 'Open Settings',
  engineError:
    'Local engine is not running: {error}. Restart the app; if this keeps happening, check that Python tooling (uv) is installed.',
  engineStarting: 'Starting local engine…',
  break: 'Break',
  focus: 'Focus',
  breakExpired: 'Break is over',
  focusExpired: 'Time is up',
  breakExpiredAria: 'Break timer, break is over',
  focusExpiredAria: 'Focus timer, time is up',
  remaining: '{kind} timer, time remaining{paused}',
  idlePausedAria: ', paused: you were away',
  pausedAria: ', paused',
  studyAria: 'Open Study after focus timer ends',
  study: 'Study',
  paused: 'Paused',
  awayWide: ': you were away',
  awayCompact: 'Away',
  resumeAria: 'Resume timer',
  pauseAria: 'Pause timer',
  resume: 'Resume',
  pause: 'Pause',
  breakOver: 'Break is over.',
  breakTime: 'Break time. Stand up, stretch, drink some water.',
  done: 'Done',
  skipBreak: 'Skip break',
  eye: 'Eye breaks (20-20-20)',
  stretch: 'Stretch',
  water: 'Water',
  takeBreak: 'Take a {minutes}-minute break',
  reminders: 'Reminders during focus',
  eyeDue: '20-20-20: look at something 20 feet away for 20 seconds.',
  waterDue: 'Time for some water.',
  stretchDue: 'Stand up and stretch for a minute.',
  dismissReminder: 'Dismiss reminder',
  ok: 'OK'
} as const

export type GlobalTimerKey = keyof typeof en

const hi: Record<GlobalTimerKey, string> = {
  panelError: '“{label}” पैनल लोड नहीं हुआ। स्क्रीन का बाकी हिस्सा अभी भी काम कर रहा है।',
  screenError: '“{label}” स्क्रीन में अनपेक्षित त्रुटि आई। बाकी ऐप अभी भी काम कर रहा है।',
  retry: 'फिर कोशिश करें',
  offline: 'ऑफ़लाइन।',
  offlineBody:
    'केवल इसी कंप्यूटर का उपयोग हो रहा है: स्थानीय मॉडल जवाब दे सकता है, लेकिन ऑनलाइन AI, आवाज़, खबरों की जाँच, लेक्चर खोज और डाउनलोड रुके हैं।',
  unknown: 'कनेक्शन की स्थिति अज्ञात।',
  unknownBody:
    'ऑफ़लाइन मोड चालू है या नहीं, जाँच नहीं हो सकी। इसलिए यह न मानें कि ऑनलाइन AI और डाउनलोड रुके हैं।',
  settings: 'सेटिंग्स खोलें',
  engineError:
    'स्थानीय इंजन नहीं चल रहा: {error}। ऐप फिर शुरू करें; यदि समस्या जारी रहे तो Python टूल (uv) इंस्टॉल है या नहीं जाँचें।',
  engineStarting: 'स्थानीय इंजन शुरू हो रहा है…',
  break: 'ब्रेक',
  focus: 'फ़ोकस',
  breakExpired: 'ब्रेक पूरा हुआ',
  focusExpired: 'समय पूरा हुआ',
  breakExpiredAria: 'ब्रेक टाइमर, ब्रेक पूरा हुआ',
  focusExpiredAria: 'फ़ोकस टाइमर, समय पूरा हुआ',
  remaining: '{kind} टाइमर, बाकी समय{paused}',
  idlePausedAria: ', रुका: आप दूर थे',
  pausedAria: ', रुका',
  studyAria: 'फ़ोकस टाइमर पूरा होने पर अध्ययन खोलें',
  study: 'अध्ययन',
  paused: 'रुका',
  awayWide: ': आप दूर थे',
  awayCompact: 'दूर',
  resumeAria: 'टाइमर फिर शुरू करें',
  pauseAria: 'टाइमर रोकें',
  resume: 'फिर शुरू',
  pause: 'रोकें',
  breakOver: 'ब्रेक पूरा हुआ।',
  breakTime: 'ब्रेक का समय। खड़े हों, शरीर स्ट्रेच करें और पानी पिएँ।',
  done: 'पूरा',
  skipBreak: 'ब्रेक छोड़ें',
  eye: 'आँखों का ब्रेक (20-20-20)',
  stretch: 'स्ट्रेच',
  water: 'पानी',
  takeBreak: '{minutes} मिनट का ब्रेक लें',
  reminders: 'फ़ोकस के दौरान रिमाइंडर',
  eyeDue: '20-20-20: 20 सेकंड के लिए 20 फ़ीट दूर की वस्तु देखें।',
  waterDue: 'पानी पीने का समय।',
  stretchDue: 'खड़े हों और एक मिनट स्ट्रेच करें।',
  dismissReminder: 'रिमाइंडर हटाएँ',
  ok: 'ठीक है'
}

export const GLOBAL_TIMER_MESSAGES: ScreenCatalogue<GlobalTimerKey> = { en, hi }

export function useGlobalTimerText() {
  const { locale } = useLocale()
  return (key: GlobalTimerKey, vars?: Record<string, string | number>): string =>
    screenText(GLOBAL_TIMER_MESSAGES, locale, key, vars)
}

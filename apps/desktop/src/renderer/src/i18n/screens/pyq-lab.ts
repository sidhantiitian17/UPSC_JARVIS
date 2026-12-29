import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  heading: 'PYQ practice lab',
  loading: 'Loading your practice history…',
  loadFailed: 'Could not load your practice history.',
  saveFailed: 'Could not save.',
  notSaved: 'Your latest change was not saved.',
  retry: 'Try again',
  backLab: 'Back to PYQ Lab',
  workedHindi: 'Worked solutions: Hindi',
  workedEnglish: 'Worked solutions: English',
  workedHelp: 'Language of existing worked solutions only. App labels follow the app language.',
  openFailed: 'Could not open this paper.'
} as const

type Key = keyof typeof en
const hi: Record<Key, string> = {
  heading: 'PYQ अभ्यास लैब',
  loading: 'अभ्यास इतिहास लोड हो रहा है…',
  loadFailed: 'अभ्यास इतिहास लोड नहीं हुआ।',
  saveFailed: 'सहेजा नहीं जा सका।',
  notSaved: 'आपका नया बदलाव सहेजा नहीं गया।',
  retry: 'फिर कोशिश करें',
  backLab: 'पीवाईक्यू लैब पर वापस',
  workedHindi: 'विस्तृत हल: हिन्दी',
  workedEnglish: 'विस्तृत हल: अंग्रेज़ी',
  workedHelp: 'केवल मौजूदा विस्तृत हल की भाषा। ऐप की भाषा से स्क्रीन के लेबल बदलते हैं।',
  openFailed: 'प्रश्नपत्र नहीं खुला।'
}
export const PYQ_LAB_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function usePyqLabText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(PYQ_LAB_MESSAGES, locale, key, vars)
}

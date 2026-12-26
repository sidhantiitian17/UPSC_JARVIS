import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  subject: 'Subjects',
  topic: 'Themes',
  microtheme: 'Microthemes',
  back: 'Back to PYQ library',
  heading: 'Explore Prelims PYQs',
  intro:
    'Search locally imported question stems and options by one or more words. Solutions and explanations are not searched. Syllabus filters use accepted local tags only.',
  filters: 'Filter past questions',
  paper: 'Paper',
  gs: 'General Studies I',
  csat: 'CSAT (General Studies II)',
  searchInput: 'Search stems and options',
  year: 'Year',
  allYears: 'All years',
  syllabus: 'Syllabus',
  allQuestions: 'All questions (including untagged)',
  search: 'Search',
  loading: 'Loading local matches…',
  matchingOne: '{total} matching question',
  matchingMany: '{total} matching questions',
  noMatches: 'No imported questions match these filters.',
  error: 'Could not load your local questions.',
  retry: 'Retry',
  matches: 'Matching questions',
  showing:
    'Showing {first}–{last} of {total}. Opening a question record may show a recorded answer.',
  openQuestion: 'Open {year} question {number}',
  pages: 'Result pages',
  previous: 'Previous page',
  next: 'Next page'
} as const

type Key = keyof typeof en
const hi: Record<Key, string> = {
  subject: 'विषय',
  topic: 'थीम',
  microtheme: 'उपविषय',
  back: 'PYQ लाइब्रेरी पर वापस जाएँ',
  heading: 'Prelims PYQ खोजें',
  intro:
    'स्थानीय रूप से आयातित प्रश्नों और विकल्पों को एक या कई शब्दों से खोजें। हल और व्याख्याएँ नहीं खोजी जातीं। सिलेबस फ़िल्टर केवल स्थानीय स्वीकृत टैग इस्तेमाल करते हैं।',
  filters: 'पिछले प्रश्नों को फ़िल्टर करें',
  paper: 'पेपर',
  gs: 'सामान्य अध्ययन I',
  csat: 'CSAT (सामान्य अध्ययन II)',
  searchInput: 'प्रश्न और विकल्प खोजें',
  year: 'वर्ष',
  allYears: 'सभी वर्ष',
  syllabus: 'सिलेबस',
  allQuestions: 'सभी प्रश्न (बिना टैग वाले भी)',
  search: 'खोजें',
  loading: 'स्थानीय मेल लोड हो रहे हैं…',
  matchingOne: '{total} मेल खाता प्रश्न',
  matchingMany: '{total} मेल खाते प्रश्न',
  noMatches: 'इन फ़िल्टरों से मेल खाता कोई आयातित प्रश्न नहीं है।',
  error: 'स्थानीय प्रश्न लोड नहीं हुए।',
  retry: 'फिर कोशिश करें',
  matches: 'मेल खाते प्रश्न',
  showing:
    '{total} में से {first}–{last} दिख रहे हैं। प्रश्न रिकॉर्ड खोलने पर दर्ज उत्तर दिख सकता है।',
  openQuestion: '{year} का प्रश्न {number} खोलें',
  pages: 'परिणाम के पृष्ठ',
  previous: 'पिछला पृष्ठ',
  next: 'अगला पृष्ठ'
}
export const PYQ_EXPLORER_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function usePyqExplorerText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(PYQ_EXPLORER_MESSAGES, locale, key, vars)
}

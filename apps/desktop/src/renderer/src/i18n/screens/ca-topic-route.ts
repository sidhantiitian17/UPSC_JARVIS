import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  back: 'Back to syllabus',
  title: 'Linked headlines',
  disclaimer:
    'Unverified local snapshot. Only your confirmed links to this exact syllabus node are included; no inferred article facts.',
  reload: 'Reload linked headlines',
  error: 'The syllabus node is missing or saved headlines could not be loaded.',
  loading: 'Loading saved linked headlines…',
  count: '{count} saved linked headlines · Page {page}',
  empty: 'No saved linked headlines on this page.',
  previous: 'Previous page',
  next: 'Next page',
  digest: 'Open general saved headline digest'
}
const hi: typeof en = {
  back: 'पाठ्यक्रम पर वापस जाएँ',
  title: 'लिंक की गई सुर्खियाँ',
  disclaimer:
    'असत्यापित स्थानीय स्नैपशॉट। केवल इस सटीक पाठ्यक्रम नोड के आपके पुष्ट लिंक शामिल हैं; लेख के तथ्यों का अनुमान नहीं लगाया गया।',
  reload: 'लिंक की गई सुर्खियाँ फिर लोड करें',
  error: 'पाठ्यक्रम नोड नहीं मिला या सहेजी गई सुर्खियाँ लोड नहीं हो सकीं।',
  loading: 'सहेजी गई लिंक की गई सुर्खियाँ लोड हो रही हैं…',
  count: '{count} सहेजी गई लिंक की गई सुर्खियाँ · पृष्ठ {page}',
  empty: 'इस पृष्ठ पर कोई सहेजी गई लिंक की गई सुर्खी नहीं है।',
  previous: 'पिछला पृष्ठ',
  next: 'अगला पृष्ठ',
  digest: 'सहेजी गई सुर्खियों का सामान्य सार खोलें'
}
export const CA_TOPIC_ROUTE_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
type Key = keyof typeof en
export function useCaTopicText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_TOPIC_ROUTE_MESSAGES, locale, key, vars)
}

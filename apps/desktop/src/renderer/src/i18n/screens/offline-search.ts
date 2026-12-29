import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  title: 'Offline related search',
  hide: 'Close offline search',
  question: 'Offline related question',
  search: 'Find related passages offline',
  localOnly: 'Separate from chat: nothing is saved as an answer or sent to an AI provider.',
  choose: 'Choose PDF pages',
  clearScope: 'Search all books instead',
  book: 'PDF for offline related search',
  selectBook: 'Select a PDF edition',
  first: 'First page',
  last: 'Last page',
  range: 'Choose up to 64 pages in the exact PDF edition.',
  truncated: 'Only the first 100 eligible books are listed.',
  noPassages: 'No related indexed passages found.',
  prepare: 'Prepare one local batch',
  prepareAll: 'Prepare all remaining batches',
  stop: 'Stop after this batch',
  stopping: 'Stopping after this batch…',
  prepareHint:
    'Prepare one batch or keep this panel open to finish all batches. Stopping lets the current batch finish.',
  failed: 'Could not check the local search. Refresh the scope or status and try again.',
  busy: 'Working locally…',
  recommendation: 'E5-small (recommended optional model)',
  alternative: 'MiniLM (optional alternative)',
  fallback: 'Keyword search (FTS5) works without a model.',
  setup:
    'Model files and the local runtime are not included. Configure a supported model outside the app. This panel does not install or activate anything.',
  directory: 'Set JARVIS_LOCAL_ONNX_DIR to the local model folder and restart after manual setup.',
  check: 'Check local search status',
  noModel: 'No usable local model detected. Keyword search remains available.',
  ready: 'Local vector index ready.',
  incomplete: 'Local index is not ready. Keyword search remains available.',
  tooLarge: 'Library exceeds the local vector index limit. Keyword search remains available.',
  progress: '{n} of {total} passages prepared.',
  caveat: 'Related passages are suggestions, not verified evidence for an answer.'
} as const
type Key = keyof typeof en
const hi: Record<Key, string> = {
  title: 'ऑफ़लाइन संबंधित खोज',
  hide: 'ऑफ़लाइन खोज बंद करें',
  question: 'ऑफ़लाइन संबंधित सवाल',
  search: 'संबंधित अंश ऑफ़लाइन खोजें',
  localOnly: 'चैट से अलग: कुछ भी उत्तर के रूप में सेव नहीं होता या AI सेवा को नहीं भेजा जाता।',
  choose: 'PDF पृष्ठ चुनें',
  clearScope: 'इसके बजाय सभी किताबों में खोजें',
  book: 'ऑफ़लाइन खोज के लिए PDF',
  selectBook: 'PDF संस्करण चुनें',
  first: 'पहला पृष्ठ',
  last: 'अंतिम पृष्ठ',
  range: 'सटीक PDF संस्करण में अधिकतम 64 पृष्ठ चुनें।',
  truncated: 'केवल पहली 100 योग्य किताबें सूची में हैं।',
  noPassages: 'संबंधित इंडेक्स किए गए अंश नहीं मिले।',
  prepare: 'एक स्थानीय बैच तैयार करें',
  prepareAll: 'बाकी सभी बैच तैयार करें',
  stop: 'इस बैच के बाद रोकें',
  stopping: 'इस बैच के बाद रुक रहा है…',
  prepareHint:
    'एक बैच तैयार करें या सभी बैच पूरे होने तक यह पैनल खुला रखें। रोकने पर मौजूदा बैच पूरा होगा।',
  failed: 'स्थानीय खोज की जाँच नहीं हो सकी। सीमा या स्थिति फिर जाँचें और दोबारा कोशिश करें।',
  busy: 'स्थानीय काम जारी है…',
  recommendation: 'E5-small (सुझाया गया वैकल्पिक मॉडल)',
  alternative: 'MiniLM (वैकल्पिक मॉडल)',
  fallback: 'बिना मॉडल के भी शब्दों से खोज (FTS5) उपलब्ध है।',
  setup:
    'मॉडल फ़ाइलें और स्थानीय रनटाइम शामिल नहीं हैं। समर्थित मॉडल को ऐप के बाहर सेट करें। यह पैनल कुछ इंस्टॉल या चालू नहीं करता।',
  directory: 'JARVIS_LOCAL_ONNX_DIR में स्थानीय मॉडल फ़ोल्डर का पता सेट करें, फिर ऐप दोबारा खोलें।',
  check: 'स्थानीय खोज की स्थिति देखें',
  noModel: 'इस्तेमाल योग्य स्थानीय मॉडल नहीं मिला। शब्दों से खोज उपलब्ध है।',
  ready: 'स्थानीय वेक्टर इंडेक्स तैयार है।',
  incomplete: 'स्थानीय इंडेक्स तैयार नहीं है। शब्दों से खोज उपलब्ध है।',
  tooLarge: 'लाइब्रेरी स्थानीय वेक्टर इंडेक्स की सीमा से बड़ी है। शब्दों से खोज उपलब्ध है।',
  progress: '{total} में से {n} अंश तैयार हैं।',
  caveat: 'संबंधित अंश सुझाव हैं, उत्तर के सत्यापित प्रमाण नहीं।'
}
export const OFFLINE_SEARCH_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function useOfflineSearchText(): (
  key: Key,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(OFFLINE_SEARCH_MESSAGES, locale, key, vars)
}

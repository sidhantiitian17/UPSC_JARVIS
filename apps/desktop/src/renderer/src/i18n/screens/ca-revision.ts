import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  practice: 'Daily linked passage practice',
  load: 'Load linked practice',
  privacyHidden: 'Private links are hidden until deletion is resolved.',
  practiceHelp:
    'Only saved links, not verified files or article facts. No scheduling or study credit.',
  date: 'Practice publication date (IST)',
  loading: 'Loading linked metadata…',
  loadError: 'Could not load saved linked practice.',
  pageCount: '{total} saved headlines with passage links · Page {page}',
  linkCount:
    '{source} · {indexed} indexed links, {unresolved} unresolved links (file not yet checked)',
  select: 'Select {title} for mixed quiz',
  choose: 'Choose {title}',
  empty: 'No saved links on this page.',
  previous: 'Previous practice page',
  next: 'Next practice page',
  selectHelp:
    'Choose 2–5 distinct linked headlines on this page for a mixed quiz ({count} selected).',
  selected: 'Selected: {title}',
  linkedRegion: 'Practice from linked local passages',
  linkedTitle: 'Local passage revision',
  linkedHelp:
    'Check what your linked PDF says, not whether the headline is true. This earns no study credit.',
  linkedStart: 'Practice from linked passages',
  linkedError: 'Local source practice could not be loaded.',
  pendingText:
    'Pending: there is not enough exact text for clear questions. Link another suitable local passage.',
  pendingEdition:
    'Pending: the original linked PDF edition or passage cannot be confirmed. Reopen the current source and try again.',
  linkedCheck: 'Check source answers',
  checkedList: 'Checked local source answers',
  matches: 'Matches the source: {answer}',
  sourceAnswer: 'Source answer: {answer}',
  page: '{title} · page {page} ·',
  pdfEdition: 'PDF edition {digest}…',
  openSource: 'Open source page {page}',
  repeat: 'Repeat this passage practice',
  noSchedule: 'Not added to your scheduled review queue.',
  mixedRegion: 'Mixed local daily quiz',
  mixedBuild: 'Build mixed quiz from selected local links',
  mixedPrivate:
    'Private source state unavailable until deletion is resolved. No saved quiz or answers shown.',
  mixedTitle: 'Mixed daily quiz · {count} selected headlines',
  mixedHelp:
    'Up to 10 local cloze questions from exact linked PDF passages. This checks what your books say, not headline truth; no AI, study credit or scheduled review.',
  mixedError: 'Local mixed quiz unavailable or changed; rebuild to continue.',
  mixedPending:
    '0/10 verified questions. Linked sources are unavailable, changed, or not sufficient for exact practice.',
  mixedCount: '{count}/10 exact questions across {passages} distinct linked passages.',
  shortage: 'Shortage: no invented or repeated questions added.',
  mixedCheck: 'Check all mixed source answers',
  changed: 'Sources changed; no answer revealed. Rebuild the mixed quiz.',
  mixedAnswers: 'Mixed source answers',
  mixedMatches: 'Matches source: {answer}',
  mixedEdition: '{title} · page {page} · exact edition {digest}…',
  mixedOpen: 'Open ordinary mixed source page {page}',
  ordinaryOnly:
    'Ordinary page opening only; the Reader does not re-prove this exact passage from this handoff.'
}
const hi: typeof en = {
  practice: 'दैनिक लिंक किए गए अंशों का अभ्यास',
  load: 'लिंक किया अभ्यास लोड करें',
  privacyHidden: 'हटाने की प्रक्रिया पूरी होने तक निजी लिंक छुपे हैं।',
  practiceHelp:
    'केवल सहेजे गए लिंक, सत्यापित फ़ाइल या लेख के तथ्य नहीं। कोई निर्धारित पुनरावृत्ति या अध्ययन क्रेडिट नहीं।',
  date: 'अभ्यास के लिए प्रकाशन की तारीख (IST)',
  loading: 'लिंक की जानकारी लोड हो रही है…',
  loadError: 'सहेजा हुआ लिंक किया अभ्यास लोड नहीं हो सका।',
  pageCount: '{total} सहेजी गई सुर्खियाँ जिनके अंश लिंक हैं · पृष्ठ {page}',
  linkCount:
    '{source} · {indexed} इंडेक्स किए लिंक, {unresolved} अपुष्ट लिंक (फ़ाइल अभी नहीं जाँची गई)',
  select: 'मिश्रित क्विज़ के लिए {title} चुनें',
  choose: '{title} चुनें',
  empty: 'इस पृष्ठ पर कोई लिंक सहेजा नहीं गया है।',
  previous: 'अभ्यास का पिछला पृष्ठ',
  next: 'अभ्यास का अगला पृष्ठ',
  selectHelp:
    'मिश्रित क्विज़ के लिए इस पृष्ठ से 2–5 अलग लिंक की गई सुर्खियाँ चुनें ({count} चुनी गईं)।',
  selected: 'चुना गया: {title}',
  linkedRegion: 'लिंक किए गए स्थानीय अंशों का अभ्यास',
  linkedTitle: 'स्थानीय अंशों की पुनरावृत्ति',
  linkedHelp:
    'जाँचें कि लिंक किए गए PDF में क्या लिखा है, यह नहीं कि सुर्खी सच है या नहीं। इससे अध्ययन क्रेडिट नहीं मिलेगा।',
  linkedStart: 'लिंक किए गए अंशों का अभ्यास करें',
  linkedError: 'स्थानीय स्रोत अभ्यास लोड नहीं हो सका।',
  pendingText:
    'लंबित: स्पष्ट प्रश्नों के लिए पर्याप्त सटीक टेक्स्ट नहीं है। कोई और उपयुक्त स्थानीय अंश लिंक करें।',
  pendingEdition:
    'लंबित: मूल लिंक किए गए PDF संस्करण या अंश की पुष्टि नहीं हो सकती। वर्तमान स्रोत फिर खोलें और प्रयास करें।',
  linkedCheck: 'स्रोत के उत्तर जाँचें',
  checkedList: 'जाँचे गए स्थानीय स्रोत उत्तर',
  matches: 'स्रोत से मेल खाता है: {answer}',
  sourceAnswer: 'स्रोत का उत्तर: {answer}',
  page: '{title} · पृष्ठ {page} ·',
  pdfEdition: 'PDF संस्करण {digest}…',
  openSource: 'स्रोत का पृष्ठ {page} खोलें',
  repeat: 'यह अंश अभ्यास फिर करें',
  noSchedule: 'आपकी निर्धारित पुनरावृत्ति सूची में नहीं जोड़ा गया।',
  mixedRegion: 'दैनिक मिश्रित स्थानीय क्विज़',
  mixedBuild: 'चुने हुए स्थानीय लिंक से मिश्रित क्विज़ बनाएँ',
  mixedPrivate:
    'हटाने की प्रक्रिया पूरी होने तक निजी स्रोत की स्थिति उपलब्ध नहीं है। कोई सहेजा हुआ क्विज़ या उत्तर नहीं दिखाया गया।',
  mixedTitle: 'दैनिक मिश्रित क्विज़ · {count} चुनी गई सुर्खियाँ',
  mixedHelp:
    'लिंक किए गए PDF के सटीक अंशों से अधिकतम 10 स्थानीय रिक्त-स्थान प्रश्न। इससे जाँच होती है कि किताब में क्या लिखा है, सुर्खी सच है या नहीं यह नहीं; AI, अध्ययन क्रेडिट या निर्धारित पुनरावृत्ति नहीं।',
  mixedError: 'स्थानीय मिश्रित क्विज़ उपलब्ध नहीं है या बदल गया है; आगे बढ़ने के लिए फिर बनाएँ।',
  mixedPending:
    '0/10 सत्यापित प्रश्न। लिंक किए गए स्रोत उपलब्ध नहीं हैं, बदल गए हैं या सटीक अभ्यास के लिए पर्याप्त नहीं हैं।',
  mixedCount: '{count}/10 सटीक प्रश्न, {passages} अलग लिंक किए गए अंशों से।',
  shortage: 'कमी है: कोई काल्पनिक या दोहराया गया प्रश्न नहीं जोड़ा गया।',
  mixedCheck: 'सभी मिश्रित स्रोत उत्तर जाँचें',
  changed: 'स्रोत बदल गए हैं; कोई उत्तर नहीं दिखाया गया। मिश्रित क्विज़ फिर बनाएँ।',
  mixedAnswers: 'मिश्रित स्रोत उत्तर',
  mixedMatches: 'स्रोत से मेल खाता है: {answer}',
  mixedEdition: '{title} · पृष्ठ {page} · सटीक संस्करण {digest}…',
  mixedOpen: 'मिश्रित स्रोत का सामान्य पृष्ठ {page} खोलें',
  ordinaryOnly:
    'केवल सामान्य पृष्ठ खुलता है; इस हैंडऑफ से रीडर इस सटीक अंश की फिर पुष्टि नहीं करता।'
}

export const CA_REVISION_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
type Key = keyof typeof en
type Vars = Record<string, string | number>
export function useCaRevisionText(): (key: Key, vars?: Vars) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_REVISION_MESSAGES, locale, key, vars)
}

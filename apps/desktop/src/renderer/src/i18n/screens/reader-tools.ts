import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  strip: 'Page strip',
  noTime: 'no time yet',
  marked: '{n} marked',
  goTo: 'Go to {label}',
  seconds: '{n} s',
  minutes: '{n} min',
  hours: '{hours} h {minutes} min',
  stripSummaryOne:
    'Time in this book: {time} on 1 page. Stronger colour means longer, a dot means a mark.',
  stripSummaryMany:
    'Time in this book: {time} on {n} pages. Stronger colour means longer, a dot means a mark.',
  stripPageDuration: 'p. {page}: {time}',
  ownerCorrected: 'Your corrected text',
  ocr: 'OCR text',
  ocrConfidence: 'OCR text · confidence {n}%',
  compareTitle: 'Compare local books',
  compareIntro:
    'Select 2–4 indexed books and a topic. Shows verified lexical passages, not a synthesized answer or proof of completeness. Nothing is sent to a model.',
  selectBooks: 'Select books',
  compareQuery: 'Comparison topic or question',
  compare: 'Compare selected books',
  compareFailed:
    'Could not verify this comparison or passage. Search again before opening a source.',
  unavailableBook: 'Unavailable book',
  indexedBook: 'Indexed book',
  compareLocation: 'Page {page} · paragraph {paragraph} · extracted character range {start}–{end}',
  compareReopen: 'Recheck and open page {page}',
  noVerified: 'No verified passage.',
  'no-match': 'No lexical candidate in the index. This does not prove the topic is absent.',
  'no-text': 'No readable text layer in the indexed source.',
  missing: 'This indexed book is no longer available.',
  unverified: 'The current PDF edition or exact passage could not be verified.',
  splitLimit: 'Select at most three books to view the pages side by side.',
  split: 'View pages side by side',
  splitLabel: 'Side-by-side pages',
  splitClose: 'Close side-by-side view',
  splitName: '{title}, page {page}',
  splitHeading: '{title} · Page {page}',
  splitCanvas: '{title} page {page}',
  splitOpening: 'Opening page…',
  splitNotLocated: 'The paragraph could not be located exactly on the page; it is quoted below.',
  splitHidden: 'Pages are hidden while a recall gate or privacy action is open.',
  splitInvalid: 'Choose valid citations from two or three distinct books.',
  splitQuestion: 'PYQ {year} · {tags}',
  splitNoTags: 'No accepted tags',
  splitFile: 'This file is not a PDF within the comparison size limit.',
  splitSize: 'This PDF is too large to compare.',
  splitEdition: 'This PDF differs from the compared edition. Compare again before reading it here.',
  splitPage: 'This page is not in the current PDF.',
  splitWidth: 'This page has an invalid width.',
  splitFailure: 'This page could not be shown.',
  evidenceLabel: 'Antigravity evidence packet review',
  evidenceHeading: 'Prepare Antigravity source excerpts',
  evidenceIntro:
    'Choose exactly which verified passages may be considered. This local preview does not send anything to Antigravity. A future connected worker would be restricted to ordering these quote IDs, not inventing an answer.',
  selectExcerpts: 'Select exact excerpts',
  evidenceLocation: '{title} · page {page}, paragraph {paragraph}',
  evidenceQuestion: 'Question for these excerpts',
  evidencePreview: 'Preview exact evidence packet',
  evidenceProposed: 'Exact proposed input (not sent)',
  evidenceConfirm:
    'I reviewed these exact excerpts and question for a proposed Antigravity request. No transfer occurs now; a future dispatch requires fresh approval.',
  evidenceReview: 'Confirm packet review (not sent)',
  evidenceVerifyFailed: 'Could not verify the exact selected evidence.',
  evidenceReviewed:
    'Exact packet reviewed locally. Not sent. Antigravity execution is not enabled.',
  evidenceStale: 'The evidence or request is no longer verified. Make a new preview.',
  relatedTitle: 'Related PYQs',
  close: 'Close',
  relatedIntro:
    'Link-based topic matches from the local owner-confirmed GS-I bank, not semantic or official validation.',
  relatedChecking: 'Checking the current source…',
  relatedFailed: 'This exact passage could not be rechecked against the loaded PDF edition.',
  relatedStale: 'The source, topic mapping or PYQ revision changed. Reopen the panel.',
  'no-mapping': 'No owner-reviewed syllabus source mapping for this exact paragraph.',
  'unverified-mapping': 'The saved topic mapping no longer matches the current source.',
  ambiguous:
    'More than one topic is mapped to this paragraph. Review the mappings before using a topic match.',
  relatedSource: 'Exact PDF passage: page {page}, paragraph {paragraph}. Topic ID: {node}.',
  relatedEmpty: 'No eligible owner-confirmed PYQs linked to this topic.',
  pyqReference: '{year} · {paper} · Q{n} · recorded paper page {page}',
  pyqRecorded: 'PYQ ID: {id} · recorded source: {url}',
  pyqReopen: 'Recheck and open PYQ {n}'
} as const

type Key = keyof typeof en
const hi: Record<Key, string> = {
  strip: 'पृष्ठ पट्टी',
  noTime: 'अभी समय दर्ज नहीं',
  marked: '{n} निशान',
  goTo: '{label} पर जाएँ',
  seconds: '{n} सेकंड',
  minutes: '{n} मिनट',
  hours: '{hours} घंटे {minutes} मिनट',
  stripSummaryOne:
    'इस किताब में समय: {time}, 1 पृष्ठ पर। गहरा रंग अधिक समय दिखाता है और बिंदु एक निशान।',
  stripSummaryMany:
    'इस किताब में समय: {time}, {n} पृष्ठों पर। गहरा रंग अधिक समय दिखाता है और बिंदु एक निशान।',
  stripPageDuration: 'पृ. {page}: {time}',
  ownerCorrected: 'आपका सुधारा हुआ टेक्स्ट',
  ocr: 'OCR से पढ़ा टेक्स्ट',
  ocrConfidence: 'OCR से पढ़ा टेक्स्ट · विश्वसनीयता का अनुमान {n}%',
  compareTitle: 'स्थानीय किताबों की तुलना करें',
  compareIntro:
    'सूचीबद्ध 2–4 किताबें और एक विषय चुनें। सिर्फ़ जाँचे गए, शब्दों से मेल खाते अंश दिखते हैं; यह न तो तैयार उत्तर है, न पूरी जानकारी का प्रमाण। किसी मॉडल को कुछ नहीं भेजा जाता।',
  selectBooks: 'किताबें चुनें',
  compareQuery: 'तुलना का विषय या सवाल',
  compare: 'चुनी हुई किताबों की तुलना करें',
  compareFailed: 'तुलना या अंश की पुष्टि नहीं हुई। स्रोत खोलने से पहले फिर से खोजें।',
  unavailableBook: 'किताब उपलब्ध नहीं',
  indexedBook: 'सूचीबद्ध किताब',
  compareLocation: 'पृष्ठ {page} · अनुच्छेद {paragraph} · निकाले गए अक्षरों की सीमा {start}–{end}',
  compareReopen: 'दोबारा जाँचकर पृष्ठ {page} खोलें',
  noVerified: 'कोई सत्यापित अंश नहीं।',
  'no-match':
    'सूची में शब्दों से मेल खाता अंश नहीं मिला। इससे यह साबित नहीं होता कि विषय किताब में नहीं है।',
  'no-text': 'सूचीबद्ध स्रोत में पढ़ने योग्य टेक्स्ट परत नहीं है।',
  missing: 'यह सूचीबद्ध किताब अब उपलब्ध नहीं है।',
  unverified: 'मौजूदा PDF संस्करण या सटीक अंश की पुष्टि नहीं हुई।',
  splitLimit: 'साथ-साथ पृष्ठ देखने के लिए अधिकतम तीन किताबें चुनें।',
  split: 'पृष्ठ साथ-साथ देखें',
  splitLabel: 'साथ-साथ पृष्ठ',
  splitClose: 'साथ-साथ पृष्ठ बंद करें',
  splitName: '{title}, पृष्ठ {page}',
  splitHeading: '{title} · पृष्ठ {page}',
  splitCanvas: '{title} पृष्ठ {page}',
  splitOpening: 'पृष्ठ खुल रहा है…',
  splitNotLocated: 'पृष्ठ पर सटीक अनुच्छेद नहीं मिला; उसका उद्धरण नीचे दिया है।',
  splitHidden: 'याद्दाश्त की जाँच या गोपनीयता कार्रवाई खुली होने पर पृष्ठ छिपे रहते हैं।',
  splitInvalid: 'दो या तीन अलग-अलग किताबों से मान्य उद्धरण चुनें।',
  splitQuestion: 'PYQ {year} · {tags}',
  splitNoTags: 'कोई स्वीकृत टैग नहीं',
  splitFile: 'यह फ़ाइल तुलना के लिए तय आकार सीमा के अंदर की PDF नहीं है।',
  splitSize: 'यह PDF तुलना के लिए बहुत बड़ी है।',
  splitEdition:
    'यह PDF तुलना में इस्तेमाल किए गए संस्करण से अलग है। यहाँ पढ़ने से पहले फिर से तुलना करें।',
  splitPage: 'यह पृष्ठ मौजूदा PDF में नहीं है।',
  splitWidth: 'इस पृष्ठ की चौड़ाई मान्य नहीं है।',
  splitFailure: 'यह पृष्ठ दिखाया नहीं जा सका।',
  evidenceLabel: 'Antigravity के लिए साक्ष्य की समीक्षा',
  evidenceHeading: 'Antigravity के लिए स्रोत अंश तैयार करें',
  evidenceIntro:
    'चुनें कि किन सत्यापित अंशों पर विचार किया जा सकता है। यह स्थानीय पूर्वावलोकन Antigravity को कुछ नहीं भेजता। भविष्य में जुड़ा कोई वर्कर केवल इन उद्धरण ID का क्रम तय कर सकेगा, नया उत्तर नहीं बना सकेगा।',
  selectExcerpts: 'सटीक अंश चुनें',
  evidenceLocation: '{title} · पृष्ठ {page}, अनुच्छेद {paragraph}',
  evidenceQuestion: 'इन अंशों के लिए सवाल',
  evidencePreview: 'सटीक साक्ष्य का पूर्वावलोकन देखें',
  evidenceProposed: 'प्रस्तावित सटीक इनपुट (भेजा नहीं गया)',
  evidenceConfirm:
    'मैंने Antigravity के प्रस्तावित अनुरोध के लिए इन्हीं सटीक अंशों और सवाल की समीक्षा की है। अभी कुछ नहीं भेजा जाता; बाद में भेजने के लिए नई मंज़ूरी चाहिए।',
  evidenceReview: 'साक्ष्य समीक्षा की पुष्टि करें (भेजा नहीं गया)',
  evidenceVerifyFailed: 'चुने गए सटीक साक्ष्य की पुष्टि नहीं हुई।',
  evidenceReviewed:
    'सटीक साक्ष्य की स्थानीय समीक्षा हुई। भेजा नहीं गया। Antigravity चलाने की सुविधा बंद है।',
  evidenceStale: 'साक्ष्य या अनुरोध की पुष्टि अब नहीं है। नया पूर्वावलोकन बनाएँ।',
  relatedTitle: 'संबंधित PYQ',
  close: 'बंद करें',
  relatedIntro:
    'GS-I के स्थानीय प्रश्न बैंक में आपके पुष्टि किए हुए लिंक से विषय मिलाए गए हैं। यह अर्थ पर आधारित या आधिकारिक सत्यापन नहीं है।',
  relatedChecking: 'मौजूदा स्रोत की जाँच हो रही है…',
  relatedFailed: 'लोड किए गए PDF संस्करण से इस सटीक अंश का मिलान दोबारा नहीं हो सका।',
  relatedStale: 'स्रोत, विषय का लिंक या PYQ का संस्करण बदल गया है। पैनल फिर खोलें।',
  'no-mapping':
    'इस सटीक अनुच्छेद के लिए सिलेबस का ऐसा कोई स्रोत लिंक नहीं है जिसकी आपने समीक्षा की हो।',
  'unverified-mapping': 'सहेजे गए विषय का लिंक अब मौजूदा स्रोत से मेल नहीं खाता।',
  ambiguous:
    'इस अनुच्छेद से एक से अधिक विषय जुड़े हैं। किसी विषय का इस्तेमाल करने से पहले लिंक जाँचें।',
  relatedSource: 'सटीक PDF अंश: पृष्ठ {page}, अनुच्छेद {paragraph}। विषय ID: {node}।',
  relatedEmpty: 'इस विषय से जुड़ा कोई योग्य PYQ नहीं है जिसकी आपने पुष्टि की हो।',
  pyqReference: '{year} · {paper} · प्रश्न {n} · दर्ज प्रश्नपत्र पृष्ठ {page}',
  pyqRecorded: 'PYQ ID: {id} · दर्ज स्रोत: {url}',
  pyqReopen: 'दोबारा जाँचकर PYQ {n} खोलें'
}

export const READER_TOOLS_MESSAGES: ScreenCatalogue<Key> = { en, hi }

export function useReaderToolsText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(READER_TOOLS_MESSAGES, locale, key, vars)
}

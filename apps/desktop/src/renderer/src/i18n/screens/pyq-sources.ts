import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  heading: 'Local reading sources',
  intro:
    'Lexical match, not an answer. These suggestions use words from the question text and search your imported PDFs on this device.',
  find: 'Find local passages',
  working: 'Working…',
  error: 'Could not load local passages. Is the local service running?',
  empty: 'No matching passages yet. Try adding a relevant PDF with selectable text in Study.',
  matched: 'Matched passages',
  titlePage: '{title} · Page {page}',
  saved: 'You saved this passage.',
  comparePassage: 'Compare {title}, page {page}',
  include: 'Include in comparison',
  terms: 'Matched words: {terms}',
  openPage: 'Open page {page}',
  remove: 'Remove passage',
  save: 'Save passage',
  compareSelected: 'Compare selected passages',
  comparison: 'Saved source comparison',
  noTags: 'No accepted tags',
  comparisonIntro:
    'Indexed excerpts from the editions you saved. Open the cited page in the Reader to see the full context.',
  sideBySide: 'View pages side by side',
  fingerprint: 'Imported file fingerprint:',
  openTitlePage: 'Open {title}, page {page}',
  practice: 'Practice source mapping',
  practiceHeading: 'Continue to local source mapping',
  practiceIntro:
    'Review reading candidates for this completed local receipt. A lexical match is not proof of relevance or the correct answer. This is not a completed second pass and changes no records. After reading, return to this question for a fresh practice attempt and review its wording cues.',
  findCandidates: 'Find local reading candidates',
  noCandidates: 'No matching local passages.',
  candidates: 'Receipt-bound reading candidates',
  previous: 'Previously saved candidate',
  lexical: 'Lexical candidate',
  editionChecked: 'PDF edition checked at lookup',
  recheck: 'Recheck and open page {page}',
  wrongReceipt: 'The source response does not match this practice receipt.',
  changed: 'The selected source candidate changed. Find local reading candidates again.',
  loadError: 'Could not load reading candidates.'
} as const

type Key = keyof typeof en
const hi: Record<Key, string> = {
  heading: 'स्थानीय पढ़ने के स्रोत',
  intro:
    'शब्द-मिलान है, उत्तर नहीं। ये सुझाव प्रश्न के शब्दों से इस डिवाइस पर आपके आयात किए PDF में खोजते हैं।',
  find: 'स्थानीय पाठ के अंश खोजें',
  working: 'काम जारी है…',
  error: 'स्थानीय पाठ के अंश नहीं मिले। क्या स्थानीय सेवा चल रही है?',
  empty: 'अभी मेल खाता कोई अंश नहीं है। Study में चयन योग्य टेक्स्ट वाला संबंधित PDF जोड़कर देखें।',
  matched: 'मेल खाते अंश',
  titlePage: '{title} · पृष्ठ {page}',
  saved: 'आपने यह अंश सहेजा है।',
  comparePassage: '{title}, पृष्ठ {page} की तुलना करें',
  include: 'तुलना में शामिल करें',
  terms: 'मेल खाते शब्द: {terms}',
  openPage: 'पृष्ठ {page} खोलें',
  remove: 'अंश हटाएँ',
  save: 'अंश सहेजें',
  compareSelected: 'चुने हुए अंशों की तुलना करें',
  comparison: 'सहेजे गए स्रोतों की तुलना',
  noTags: 'कोई स्वीकृत टैग नहीं',
  comparisonIntro:
    'आपके सहेजे संस्करणों से अनुक्रमित अंश। पूरा संदर्भ देखने के लिए Reader में उद्धृत पृष्ठ खोलें।',
  sideBySide: 'पृष्ठ साथ-साथ देखें',
  fingerprint: 'आयातित फ़ाइल का पहचान-कोड:',
  openTitlePage: '{title}, पृष्ठ {page} खोलें',
  practice: 'अभ्यास से जुड़े स्रोत',
  practiceHeading: 'स्थानीय स्रोतों पर जाएँ',
  practiceIntro:
    'इस पूरे हो चुके स्थानीय प्रयास की रसीद के लिए पढ़ने के सुझाव देखें। शब्द-मिलान प्रासंगिकता या सही उत्तर का प्रमाण नहीं है। यह पूरा हुआ दूसरा प्रयास नहीं है और किसी रिकॉर्ड को नहीं बदलता। पढ़ने के बाद इस प्रश्न पर लौटकर नया अभ्यास करें और शब्दों से जुड़े संकेत देखें।',
  findCandidates: 'पढ़ने के स्थानीय सुझाव खोजें',
  noCandidates: 'मेल खाता कोई स्थानीय अंश नहीं है।',
  candidates: 'अभ्यास रसीद से जुड़े पढ़ने के सुझाव',
  previous: 'पहले सहेजा गया सुझाव',
  lexical: 'शब्द-मिलान का सुझाव',
  editionChecked: 'खोज के समय PDF का संस्करण जाँचा गया',
  recheck: 'फिर जाँचें और पृष्ठ {page} खोलें',
  wrongReceipt: 'स्रोत का जवाब इस अभ्यास की रसीद से मेल नहीं खाता।',
  changed: 'चुना गया स्रोत बदल गया है। पढ़ने के स्थानीय सुझाव फिर खोजें।',
  loadError: 'पढ़ने के सुझाव लोड नहीं हुए।'
}
export const PYQ_SOURCE_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function usePyqSourceText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(PYQ_SOURCE_MESSAGES, locale, key, vars)
}

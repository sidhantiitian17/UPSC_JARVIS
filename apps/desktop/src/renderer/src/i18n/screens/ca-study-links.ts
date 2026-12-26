import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  page: 'Page {page}',
  saved: 'Saved by you',
  staticEvidence: 'Static study evidence',
  verified:
    '{pages} verified-equivalent pages · {sessions} passed source-check sessions (distinct node and descendant scope).',
  direct:
    '{count} directly tagged recorded sessions (finished or skipped; not necessarily verified).',
  noTarget: 'No page target configured.',
  overlap:
    '{count} configured target pages across nodes; percentage omitted for overlapping scope allocation.',
  targetPercent: '{percent}% of configured page targets.',
  noVerified: 'No verified static evidence yet.',
  evidenceDisclaimer: 'This is not proof of understanding or article correctness.',
  unavailable: 'Static study evidence is unavailable for this node. No inference made.',
  indexed: 'Indexed preview, not file-verified',
  words: 'Matched words: {words}',
  openPage: 'Open local page {page}',
  syllabus: 'Open syllabus',
  remove: 'Remove link',
  linkNode: 'Link syllabus topic',
  linkPassage: 'Link local passage',
  find: 'Find local study links',
  checking: 'Checking local study material…',
  loadError: 'Could not load your local study links.',
  region: 'Local study links',
  help: 'These are local keyword matches, not evidence for the article. No article text was downloaded. Links are saved only when you choose them.',
  search: 'Search your local study material',
  placeholder: 'Or leave blank to use the headline',
  searchAction: 'Search local material',
  yourLinks: 'Your saved links',
  byHeadline: 'Suggested by headline words',
  bySearch: 'Matches for your search',
  noMatches: 'No new matches. Try another local search or add study material.',
  verify: 'Verify selected linked passage',
  verifyBusy: 'Checking exact local PDF edition…',
  verifyError: 'Could not verify the selected passage.',
  pending: 'Pending: the confirmed link or exact PDF edition cannot be verified.',
  passageMeta: '{title} · page {page} · characters {start}–{end} (end exclusive) · PDF SHA-256',
  truncated: 'Only the first 480 characters of the verified passage are displayed.',
  passageDisclaimer:
    'Verified local PDF text, not article or legal facts. Nothing is recorded or graded.'
}
const hi: typeof en = {
  page: 'पृष्ठ {page}',
  saved: 'आपके द्वारा सहेजा गया',
  staticEvidence: 'स्थिर अध्ययन प्रमाण',
  verified:
    '{pages} सत्यापित-समतुल्य पृष्ठ · {sessions} उत्तीर्ण स्रोत-जाँच सत्र (इस नोड और उसके अधीन नोड की अलग गिनती)।',
  direct: '{count} सीधे टैग किए गए दर्ज सत्र (समाप्त या छोड़े गए; ज़रूरी नहीं कि सत्यापित हों)।',
  noTarget: 'पृष्ठ लक्ष्य निर्धारित नहीं है।',
  overlap:
    'नोड में कुल {count} निर्धारित लक्ष्य पृष्ठ; एक-दूसरे पर आने वाले दायरों के कारण प्रतिशत नहीं दिया गया।',
  targetPercent: 'निर्धारित पृष्ठ लक्ष्यों का {percent}%।',
  noVerified: 'अभी कोई सत्यापित स्थिर अध्ययन प्रमाण नहीं है।',
  evidenceDisclaimer: 'यह समझ या लेख की सटीकता का प्रमाण नहीं है।',
  unavailable: 'इस नोड का स्थिर अध्ययन प्रमाण उपलब्ध नहीं है। कोई अनुमान नहीं लगाया गया।',
  indexed: 'इंडेक्स का पूर्वावलोकन, फ़ाइल से सत्यापित नहीं',
  words: 'मिलते हुए शब्द: {words}',
  openPage: 'स्थानीय पृष्ठ {page} खोलें',
  syllabus: 'पाठ्यक्रम खोलें',
  remove: 'लिंक हटाएँ',
  linkNode: 'पाठ्यक्रम विषय लिंक करें',
  linkPassage: 'स्थानीय अंश लिंक करें',
  find: 'स्थानीय अध्ययन लिंक खोजें',
  checking: 'स्थानीय अध्ययन सामग्री जाँची जा रही है…',
  loadError: 'आपके स्थानीय अध्ययन लिंक लोड नहीं हो सके।',
  region: 'स्थानीय अध्ययन लिंक',
  help: 'ये स्थानीय कीवर्ड के मिलान हैं, लेख का प्रमाण नहीं। लेख का टेक्स्ट डाउनलोड नहीं किया गया। लिंक केवल आपके चुनने पर सहेजे जाते हैं।',
  search: 'अपनी स्थानीय अध्ययन सामग्री खोजें',
  placeholder: 'या सुर्खी इस्तेमाल करने के लिए खाली छोड़ें',
  searchAction: 'स्थानीय सामग्री खोजें',
  yourLinks: 'आपके सहेजे गए लिंक',
  byHeadline: 'सुर्खी के शब्दों से सुझाए गए',
  bySearch: 'आपकी खोज के मिलान',
  noMatches: 'नए मिलान नहीं हैं। कोई और स्थानीय खोज करें या अध्ययन सामग्री जोड़ें।',
  verify: 'चुना हुआ लिंक किया अंश सत्यापित करें',
  verifyBusy: 'सटीक स्थानीय PDF संस्करण जाँचा जा रहा है…',
  verifyError: 'चुने हुए अंश का सत्यापन नहीं हो सका।',
  pending: 'लंबित: पुष्ट लिंक या सटीक PDF संस्करण सत्यापित नहीं हो सकता।',
  passageMeta: '{title} · पृष्ठ {page} · अक्षर {start}–{end} (अंत शामिल नहीं) · PDF SHA-256',
  truncated: 'सत्यापित अंश के केवल पहले 480 अक्षर दिखाए गए हैं।',
  passageDisclaimer:
    'सत्यापित स्थानीय PDF टेक्स्ट, लेख या कानूनी तथ्य नहीं। कुछ भी दर्ज नहीं किया जाता या ग्रेड नहीं दिया जाता।'
}
export const CA_STUDY_LINKS_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
type Key = keyof typeof en
export function useCaStudyLinksText(): (
  key: Key,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_STUDY_LINKS_MESSAGES, locale, key, vars)
}

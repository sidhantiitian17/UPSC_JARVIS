import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  review: 'Monthly headline review',
  reviewHelp:
    'Group saved headline metadata by your own tracker categories. This is not an article summary or a verified monthly news record; no private notes or passage excerpts are included.',
  month: 'Publication month (IST)',
  loading: 'Loading month…',
  load: 'Load monthly review',
  loadError: 'Could not load this month from saved headlines.',
  copyOk: 'Copied this page to your clipboard.',
  copyError: 'Clipboard unavailable. Select the preview text to copy it manually.',
  entries: 'Saved entries {start}–{end} of {count}',
  pageEmpty: 'No entries on this page; {count} saved in this month.',
  partial: 'Partial month view · Page {page}. Reload after tracker, link or source changes.',
  all: 'All currently saved entries · Page {page}. Reload after tracker, link or source changes.',
  previous: 'Previous page',
  next: 'Next page',
  reload: 'Reload this page',
  category: 'Owner category: {category}',
  bill: 'bill',
  scheme: 'scheme',
  index: 'index',
  report: 'report',
  other: 'other',
  unclassified: 'Unclassified',
  links: 'Owner-confirmed syllabus links',
  previewPage: 'Markdown preview for this page',
  copyPage: 'Copy this page',
  localOnly: 'Local clipboard only. Nothing is saved to a vault or published automatically.',
  compilation: 'Complete monthly metadata compilation',
  compile: 'Compile all saved headlines for {month}',
  compileHelp:
    'A complete snapshot of this locally saved month, not complete news coverage or verified facts. Private notes and source excerpts are excluded. Preview before copying or saving a new Markdown file.',
  previewMonth: 'Preview complete month',
  complete: 'All {count} currently saved entries included · IST publication month.',
  withheld:
    '{count} source URL(s) withheld for safety; those headlines are included without links.',
  markdown: 'Complete month Markdown preview',
  copyMonth: 'Copy complete month',
  copyMonthOk: 'Copied complete metadata snapshot to local clipboard.',
  newVault:
    'New file in selected local vault: {filename}. No existing file will be overwritten. Preview capability expires after five minutes.',
  confirm:
    'I reviewed this exact complete-month snapshot and want to create a new local vault file.',
  save: 'Confirm save complete month',
  noVault:
    'No live vault-save capability. Select an existing vault in Settings and preview again to save; local copy remains available.',
  checking: 'Checking complete local month…',
  compileError: 'Could not verify this complete month. Preview again or use paged review.',
  saveUncertain:
    'Save could not be confirmed. The outcome may be uncertain: inspect {filename} in your selected local vault before previewing again. No existing vault file is replaced.',
  saved: 'Saved new local file: {filename}.',
  savedWarning:
    'Saved new local file: {filename}. Check the local vault for a possible staging-file cleanup warning.'
}
const hi: typeof en = {
  review: 'मासिक सुर्खियों की समीक्षा',
  reviewHelp:
    'सहेजी गई सुर्खियों की जानकारी को अपनी ट्रैकर श्रेणियों के अनुसार समूहों में देखें। यह लेख का सार या सत्यापित मासिक समाचार रिकॉर्ड नहीं है; इसमें निजी नोट या अंश शामिल नहीं हैं।',
  month: 'प्रकाशन का महीना (IST)',
  loading: 'महीना लोड हो रहा है…',
  load: 'मासिक समीक्षा लोड करें',
  loadError: 'सहेजी गई सुर्खियों से यह महीना लोड नहीं हो सका।',
  copyOk: 'यह पृष्ठ आपके क्लिपबोर्ड पर कॉपी किया गया।',
  copyError: 'क्लिपबोर्ड उपलब्ध नहीं है। पूर्वावलोकन का टेक्स्ट चुनकर खुद कॉपी करें।',
  entries: 'सहेजी गई प्रविष्टियाँ {start}–{end} / {count}',
  pageEmpty: 'इस पृष्ठ पर कोई प्रविष्टि नहीं है; इस महीने {count} सहेजी गई हैं।',
  partial: 'महीने का आंशिक दृश्य · पृष्ठ {page}। ट्रैकर, लिंक या स्रोत बदलने के बाद फिर लोड करें।',
  all: 'अभी सहेजी गई सभी प्रविष्टियाँ · पृष्ठ {page}। ट्रैकर, लिंक या स्रोत बदलने के बाद फिर लोड करें।',
  previous: 'पिछला पृष्ठ',
  next: 'अगला पृष्ठ',
  reload: 'यह पृष्ठ फिर लोड करें',
  category: 'मालिक की श्रेणी: {category}',
  bill: 'विधेयक',
  scheme: 'योजना',
  index: 'सूचकांक',
  report: 'रिपोर्ट',
  other: 'अन्य',
  unclassified: 'बिना श्रेणी',
  links: 'मालिक द्वारा पुष्ट पाठ्यक्रम लिंक',
  previewPage: 'इस पृष्ठ का Markdown पूर्वावलोकन',
  copyPage: 'यह पृष्ठ कॉपी करें',
  localOnly: 'केवल स्थानीय क्लिपबोर्ड। किसी वॉल्ट में अपने-आप सहेजा या प्रकाशित नहीं किया जाता।',
  compilation: 'पूरे महीने की जानकारी का संकलन',
  compile: '{month} की सभी सहेजी गई सुर्खियों का संकलन करें',
  compileHelp:
    'इस स्थानीय सहेजे गए महीने का पूरा स्नैपशॉट, न कि पूरे समाचार या सत्यापित तथ्य। निजी नोट और स्रोत अंश शामिल नहीं हैं। कॉपी करने या नई Markdown फ़ाइल सहेजने से पहले पूर्वावलोकन करें।',
  previewMonth: 'पूरे महीने का पूर्वावलोकन करें',
  complete: 'अभी सहेजी गई सभी {count} प्रविष्टियाँ शामिल हैं · प्रकाशन का महीना IST में।',
  withheld: 'सुरक्षा के लिए {count} स्रोत URL रोक दिए गए; वे सुर्खियाँ बिना लिंक के शामिल हैं।',
  markdown: 'पूरे महीने का Markdown पूर्वावलोकन',
  copyMonth: 'पूरा महीना कॉपी करें',
  copyMonthOk: 'पूरी जानकारी का स्नैपशॉट स्थानीय क्लिपबोर्ड पर कॉपी किया गया।',
  newVault:
    'चुने हुए स्थानीय वॉल्ट में नई फ़ाइल: {filename}। कोई मौजूदा फ़ाइल नहीं बदली जाएगी। पूर्वावलोकन की अनुमति पाँच मिनट बाद समाप्त होती है।',
  confirm:
    'मैंने इस पूरे महीने के ठीक इसी स्नैपशॉट की समीक्षा की है और एक नई स्थानीय वॉल्ट फ़ाइल बनाना चाहता हूँ।',
  save: 'पूरे महीने को सहेजने की पुष्टि करें',
  noVault:
    'वॉल्ट में सहेजने की सक्रिय अनुमति नहीं है। सहेजने के लिए Settings में कोई मौजूदा वॉल्ट चुनें और फिर पूर्वावलोकन करें; स्थानीय कॉपी उपलब्ध है।',
  checking: 'पूरा स्थानीय महीना जाँचा जा रहा है…',
  compileError:
    'इस पूरे महीने की पुष्टि नहीं हो सकी। फिर पूर्वावलोकन करें या पृष्ठवार समीक्षा करें।',
  saveUncertain:
    'सहेजने की पुष्टि नहीं हो सकी। परिणाम अनिश्चित हो सकता है: फिर पूर्वावलोकन करने से पहले चुने हुए स्थानीय वॉल्ट में {filename} की जाँच करें। कोई मौजूदा वॉल्ट फ़ाइल नहीं बदली जाती।',
  saved: 'नई स्थानीय फ़ाइल सहेजी गई: {filename}।',
  savedWarning:
    'नई स्थानीय फ़ाइल सहेजी गई: {filename}। अस्थायी फ़ाइल हटाने से संबंधित संभावित चेतावनी के लिए स्थानीय वॉल्ट जाँचें।'
}
export const CA_MONTHLY_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
type Key = keyof typeof en
type Vars = Record<string, string | number>
export type MonthlyNotice = { key: Key; vars?: Vars }
export const monthlyNotice = (key: Key, vars?: Vars): MonthlyNotice => ({ key, vars })

export function useMonthlyText(): (key: Key, vars?: Vars) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_MONTHLY_MESSAGES, locale, key, vars)
}

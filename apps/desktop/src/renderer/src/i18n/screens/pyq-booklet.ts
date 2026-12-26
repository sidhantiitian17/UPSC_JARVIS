import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  shelfIdle: 'No local file checked.',
  shelfLimit: 'Refused: PDF exceeds 64 MiB.',
  shelfChecking: 'Checking local bytes…',
  shelfNotPdf: 'Refused: not a bounded PDF.',
  shelfMatched: 'Exact edition match. No scoring available.',
  shelfMismatch: 'Refused: edition digest differs.',
  shelfFailed: 'Could not verify local file.',
  back: 'Back to PYQ Lab',
  heading: 'Original booklet edition checker',
  intro:
    '22 edition references reported in the PR, not independently validated against UPSC. Choose your authorized local copy. A checked edition can be previewed locally. The app does not download, save, or score the paper.',
  edition: 'Paper edition',
  digest: 'Pinned digest: {digest}',
  authorize: 'I am authorized to use this private local PDF.',
  upload: 'Local booklet PDF',
  close: 'Close checked original',
  loading: 'Loading local preview…',
  open: 'Open checked original',
  openFailed: 'Could not open this local PDF within preview limits.',
  pageFailed: 'Could not render this page within local preview limits.',
  viewerNote: 'No links, selection, or scoring. Unsupported content may be omitted.',
  originalPage: 'Original booklet page {page}',
  localPage: 'Local PDF page {page}',
  rendering: 'Rendering page {page}…',
  pageStatus: 'Page {page} of {total}',
  unverifiedOpening: 'Opening unverified private PDF locally…',
  checkedOpening: 'Opening checked booklet locally…',
  unverifiedPreview: 'Unverified private PDF preview',
  checkedPreview: 'Checked original PDF preview',
  unverifiedNotice: 'Edition unverified. Private local canvas preview only.',
  checkedNotice: 'Local canvas preview only.',
  previous: 'Previous page',
  next: 'Next page'
} as const

type Key = keyof typeof en
const hi: Record<Key, string> = {
  shelfIdle: 'कोई स्थानीय फ़ाइल जाँची नहीं गई।',
  shelfLimit: 'अस्वीकार: PDF 64 MiB से बड़ी है।',
  shelfChecking: 'स्थानीय फ़ाइल के बाइट जाँचे जा रहे हैं…',
  shelfNotPdf: 'अस्वीकार: PDF वैध या तय सीमा में नहीं है।',
  shelfMatched: 'सटीक संस्करण मिला। स्कोर उपलब्ध नहीं है।',
  shelfMismatch: 'अस्वीकार: संस्करण का पहचान-कोड अलग है।',
  shelfFailed: 'स्थानीय फ़ाइल की पुष्टि नहीं हो सकी।',
  back: 'PYQ Lab पर वापस जाएँ',
  heading: 'मूल प्रश्नपत्र का संस्करण जाँचें',
  intro:
    'PR में 22 संस्करण संदर्भ दिए गए हैं, UPSC से स्वतंत्र पुष्टि नहीं हुई है। अपनी अधिकृत स्थानीय प्रति चुनें। जाँचे हुए संस्करण का पूर्वावलोकन स्थानीय रूप से देख सकते हैं। ऐप प्रश्नपत्र न डाउनलोड करता है, न सहेजता है और न स्कोर करता है।',
  edition: 'प्रश्नपत्र का संस्करण',
  digest: 'तय पहचान-कोड: {digest}',
  authorize: 'मुझे यह निजी स्थानीय PDF इस्तेमाल करने का अधिकार है।',
  upload: 'स्थानीय प्रश्नपत्र PDF',
  close: 'जाँचा हुआ मूल प्रश्नपत्र बंद करें',
  loading: 'स्थानीय पूर्वावलोकन खुल रहा है…',
  open: 'जाँचा हुआ मूल प्रश्नपत्र खोलें',
  openFailed: 'पूर्वावलोकन की सीमा के अंदर यह स्थानीय PDF नहीं खोल पाए।',
  pageFailed: 'स्थानीय पूर्वावलोकन की सीमा के अंदर यह पृष्ठ नहीं दिखा पाए।',
  viewerNote: 'लिंक, टेक्स्ट चयन या स्कोर नहीं है। असमर्थित सामग्री छूट सकती है।',
  originalPage: 'मूल प्रश्नपत्र पृष्ठ {page}',
  localPage: 'स्थानीय PDF पृष्ठ {page}',
  rendering: 'पृष्ठ {page} बनाया जा रहा है…',
  pageStatus: 'पृष्ठ {page} / {total}',
  unverifiedOpening: 'असत्यापित निजी PDF स्थानीय रूप से खुल रही है…',
  checkedOpening: 'जाँचा हुआ प्रश्नपत्र स्थानीय रूप से खुल रहा है…',
  unverifiedPreview: 'असत्यापित निजी PDF का पूर्वावलोकन',
  checkedPreview: 'जाँचे हुए मूल PDF का पूर्वावलोकन',
  unverifiedNotice: 'संस्करण असत्यापित है। केवल निजी स्थानीय चित्र पूर्वावलोकन है।',
  checkedNotice: 'केवल स्थानीय चित्र पूर्वावलोकन है।',
  previous: 'पिछला पृष्ठ',
  next: 'अगला पृष्ठ'
}
export const PYQ_BOOKLET_MESSAGES: ScreenCatalogue<Key> = { en, hi }

export function usePyqBookletText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(PYQ_BOOKLET_MESSAGES, locale, key, vars)
}

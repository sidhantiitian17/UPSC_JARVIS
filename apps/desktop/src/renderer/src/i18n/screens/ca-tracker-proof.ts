import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  document: 'Local PDF document {id} · page {page} · characters {start}–{end} (end exclusive)',
  bookHash: 'PDF SHA-256 {hash}',
  exactDigest: 'Exact passage digest {digest}',
  quoteDisclaimer:
    'Checked local text only. This does not validate owner-entered fields or article, scheme, rank or legal facts.',
  name: 'Name',
  edition: 'Edition',
  year: 'Year',
  reportingBody: 'Reporting body',
  rank: 'Rank (owner-entered)',
  valueUnits: 'Value / units',
  unknown: 'Unknown',
  attachRegion: 'Attach checked local tracker passage',
  pickerHelp:
    'Optional source: only an existing owner-linked PDF chunk. Select and check it before attaching; nothing is inferred from the headline.',
  reload: 'Reload linked passages',
  find: 'Find saved linked passages',
  noSaved: 'No saved linked passages. Use Local study links to select a passage first.',
  linked: 'Linked local passage',
  choose: 'Choose saved passage',
  page: 'page {page}',
  preview: 'Preview exact tracker passage',
  checking: 'Checking local PDF…',
  attach: 'Attach this exact checked passage on save',
  verifyError: 'Could not verify this saved local passage. No source was attached.',
  previewPending:
    'Pending: exact currently linked PDF text could not be verified. No source was attached.',
  sourceChanged:
    'Pending: source or saved tracker changed. No checked passage available; refresh and preview again.',
  recheckError:
    'Pending: the current tracker or source could not be checked. Reload before another use.',
  noReceipt:
    'No saved local passage receipt. Owner-entered details are not independently verified.',
  recheckRegion: 'Recheck saved tracker source for revision',
  recheckHelp:
    'Saved source receipt · recheck exact current link and file before each revision use. No automatic fact verification or study credit.',
  confirmRecheck: 'I want to recheck this saved source for my local revision',
  recheck: 'Recheck saved tracker passage',
  rechecking: 'Rechecking exact local text…',
  explicitRevision: 'Checked for this explicit revision request. No grades or coverage recorded.'
}
const hi: typeof en = {
  document: 'स्थानीय PDF दस्तावेज़ {id} · पृष्ठ {page} · अक्षर {start}–{end} (अंत शामिल नहीं)',
  bookHash: 'PDF SHA-256 {hash}',
  exactDigest: 'सटीक अंश डाइजेस्ट {digest}',
  quoteDisclaimer:
    'केवल स्थानीय टेक्स्ट जाँचा गया। इससे मालिक द्वारा डाले गए विवरण, लेख, योजना, रैंक या कानूनी तथ्यों की पुष्टि नहीं होती।',
  name: 'नाम',
  edition: 'संस्करण',
  year: 'वर्ष',
  reportingBody: 'रिपोर्टिंग संस्था',
  rank: 'रैंक (मालिक द्वारा दर्ज)',
  valueUnits: 'मान / इकाइयाँ',
  unknown: 'अज्ञात',
  attachRegion: 'जाँचा हुआ स्थानीय ट्रैकर अंश संलग्न करें',
  pickerHelp:
    'वैकल्पिक स्रोत: केवल मालिक द्वारा पहले से लिंक किया गया PDF अंश। संलग्न करने से पहले इसे चुनें और जाँचें; सुर्खी से कोई अनुमान नहीं लगाया जाता।',
  reload: 'लिंक किए गए अंश फिर लोड करें',
  find: 'सहेजे गए लिंक किए अंश खोजें',
  noSaved: 'कोई सहेजा गया लिंक किया अंश नहीं है। पहले स्थानीय अध्ययन लिंक में अंश चुनें।',
  linked: 'लिंक किया गया स्थानीय अंश',
  choose: 'सहेजा गया अंश चुनें',
  page: 'पृष्ठ {page}',
  preview: 'सटीक ट्रैकर अंश का पूर्वावलोकन करें',
  checking: 'स्थानीय PDF जाँचा जा रहा है…',
  attach: 'सहेजते समय यह सटीक जाँचा हुआ अंश संलग्न करें',
  verifyError: 'इस सहेजे गए स्थानीय अंश की पुष्टि नहीं हो सकी। कोई स्रोत संलग्न नहीं किया गया।',
  previewPending:
    'लंबित: वर्तमान लिंक किए गए PDF के सटीक टेक्स्ट की पुष्टि नहीं हो सकी। कोई स्रोत संलग्न नहीं किया गया।',
  sourceChanged:
    'लंबित: स्रोत या सहेजा गया ट्रैकर बदल गया है। कोई जाँचा हुआ अंश उपलब्ध नहीं है; फिर लोड करें और पूर्वावलोकन करें।',
  recheckError:
    'लंबित: वर्तमान ट्रैकर या स्रोत की जाँच नहीं हो सकी। फिर इस्तेमाल करने से पहले लोड करें।',
  noReceipt:
    'कोई सहेजी गई स्थानीय अंश रसीद नहीं है। मालिक के दर्ज विवरण स्वतंत्र रूप से सत्यापित नहीं हैं।',
  recheckRegion: 'पुनरावृत्ति के लिए सहेजा गया ट्रैकर स्रोत फिर जाँचें',
  recheckHelp:
    'सहेजी गई स्रोत रसीद · हर पुनरावृत्ति से पहले सटीक वर्तमान लिंक और फ़ाइल फिर जाँचें। अपने-आप तथ्य सत्यापन या अध्ययन क्रेडिट नहीं।',
  confirmRecheck: 'मैं अपनी स्थानीय पुनरावृत्ति के लिए यह सहेजा गया स्रोत फिर जाँचना चाहता हूँ।',
  recheck: 'सहेजा गया ट्रैकर अंश फिर जाँचें',
  rechecking: 'सटीक स्थानीय टेक्स्ट फिर जाँचा जा रहा है…',
  explicitRevision:
    'इस स्पष्ट पुनरावृत्ति अनुरोध के लिए जाँचा गया। कोई ग्रेड या कवरेज दर्ज नहीं हुई।'
}
export const CA_TRACKER_PROOF_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
export type CaTrackerProofKey = keyof typeof en
export function useTrackerProofText(): (
  key: CaTrackerProofKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_TRACKER_PROOF_MESSAGES, locale, key, vars)
}

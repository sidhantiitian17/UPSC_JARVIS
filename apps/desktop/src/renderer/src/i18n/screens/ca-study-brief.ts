import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  brief: 'Daily microtheme study brief',
  briefHelp:
    'Organize saved headlines by owner-linked stored microtheme IDs. Each link can be explicitly reconfirmed against the current loaded local ontology; stored labels can change. This is local triage, not topic coverage, a news summary, relevance score or verified article account.',
  date: 'Brief publication date (IST)',
  load: 'Load study brief',
  refresh: 'Refresh study brief',
  loading: 'Reading saved headline metadata…',
  loadError: 'Could not load this study brief. Try again.',
  refreshEdition:
    'Edition review changed or could not be verified. Load the study brief again before relying on any confirmation.',
  changedLinks: 'Saved links or imports changed. Load the brief again to see current groups.',
  count: '{count} saved headline records for {day} · Page {page}',
  pageCounts:
    'This page: {single} single stored link · {multiple} multiple stored links · {pending} no bounded stored group · {blocked} blocked.',
  editionCount:
    '{count} current ontology editions verified (headline records on this page with every bounded stored microtheme link reconfirmed). Edition reconfirmation does not establish coverage or study credit.',
  empty: 'No saved headlines on this page.',
  blocked:
    'Stored source metadata did not match its authorized identity. No source link or practice offered.',
  pendingGroup:
    'No bounded reviewed stored microtheme group. Review your local links; no topic was guessed.',
  unresolvedNode:
    '{count} other or unresolved syllabus links (not reviewed stored microtheme rows).',
  beyondList:
    '{count} stored reviewed microtheme links exceed the bounded list. No subset was assumed.',
  linkCounts:
    '{indexed} indexed links · {unresolved} unresolved passage links (file not yet checked)',
  reviewLinks: 'Review local links for {title}',
  prevPage: 'Previous brief page',
  nextPage: 'Next brief page',
  selectedRegion: 'Selected headline study links',
  selected: 'Selected: {title}',
  selectedHelp:
    'Open the existing local link and exact passage checks. No automatic practice or study credit.',
  editionRegion: 'Edition review for {title}',
  reconfirmed: 'Owner reconfirmed the current loaded local edition · {when}',
  editionPending:
    'Pending edition reconfirmation. Owner-linked stored ID; current ontology edition not reverified.',
  editionBlocked:
    'Current source, link or ontology membership is unavailable. Refresh the saved material before attempting reconfirmation.',
  preview: 'Preview current edition for {title}',
  reviewRevoke: 'Review revocation for {title}',
  previewRegion: 'Exact edition preview for {title}',
  reviewCurrent: 'Review the current loaded local edition',
  sourceSnapshot: 'Saved source snapshot',
  liveFeed: 'Live feed',
  ownerSnapshot: 'Owner-supplied snapshot',
  generation: 'Current local ontology generation',
  roster: 'Roster SHA-256',
  lineage: 'Lineage SHA-256',
  path: 'Exact proposed local path',
  expiry: 'Preview expires',
  confirmConsent: 'I reviewed this exact saved source and local ontology path',
  confirm: 'Confirm current edition',
  revokeRegion: 'Review edition revocation for {title}',
  revokeHelp:
    'Remove the saved edition confirmation for this link only. The stored headline and syllabus link remain unchanged.',
  revokeConsent: 'I confirm revocation of this saved edition receipt',
  revoke: 'Revoke edition confirmation',
  cancel: 'Cancel edition review',
  checking: 'Checking saved edition evidence…',
  editionError: 'Could not verify this request. Refresh the study brief before trying again.',
  editionChanged: 'Edition or saved link changed. Refresh the study brief before reviewing again.',
  editionDisclaimer:
    'Local edition confirmation only: no article verification, official syllabus claim, topic coverage or study credit.'
}
const hi: typeof en = {
  brief: 'दैनिक सूक्ष्म-विषय अध्ययन संक्षेप',
  briefHelp:
    'सहेजी गई सुर्खियों को मालिक द्वारा लिंक किए गए सूक्ष्म-विषय के सहेजे गए ID के अनुसार व्यवस्थित करें। हर लिंक की वर्तमान लोड की गई स्थानीय ऑण्टोलॉजी से स्पष्ट रूप से फिर पुष्टि की जा सकती है; सहेजे गए लेबल बदल सकते हैं। यह स्थानीय वर्गीकरण है, विषय कवरेज, समाचार सार, प्रासंगिकता स्कोर या सत्यापित लेख विवरण नहीं।',
  date: 'संक्षेप की प्रकाशन तारीख (IST)',
  load: 'अध्ययन संक्षेप लोड करें',
  refresh: 'अध्ययन संक्षेप फिर लोड करें',
  loading: 'सहेजी गई सुर्खियों की जानकारी पढ़ी जा रही है…',
  loadError: 'यह अध्ययन संक्षेप लोड नहीं हो सका। फिर प्रयास करें।',
  refreshEdition:
    'संस्करण की समीक्षा बदल गई है या उसकी पुष्टि नहीं हो सकी। किसी पुष्टि पर भरोसा करने से पहले अध्ययन संक्षेप फिर लोड करें।',
  changedLinks: 'सहेजे गए लिंक या आयात बदल गए हैं। वर्तमान समूह देखने के लिए संक्षेप फिर लोड करें।',
  count: '{day} के {count} सहेजे गए सुर्खी रिकॉर्ड · पृष्ठ {page}',
  pageCounts:
    'इस पृष्ठ पर: {single} एक सहेजे गए लिंक वाले · {multiple} कई सहेजे गए लिंक वाले · {pending} बिना सीमित सहेजे गए समूह के · {blocked} रोके गए।',
  editionCount:
    '{count} वर्तमान ऑण्टोलॉजी संस्करण सत्यापित (इस पृष्ठ पर उन सुर्खियों के रिकॉर्ड जिनके प्रत्येक सीमित सहेजे गए सूक्ष्म-विषय लिंक की फिर पुष्टि हुई)। संस्करण की फिर पुष्टि से कवरेज या अध्ययन क्रेडिट तय नहीं होता।',
  empty: 'इस पृष्ठ पर कोई सहेजी गई सुर्खी नहीं है।',
  blocked:
    'सहेजा गया स्रोत मेटाडेटा उसकी अधिकृत पहचान से मेल नहीं खाता। कोई स्रोत लिंक या अभ्यास उपलब्ध नहीं कराया गया।',
  pendingGroup:
    'कोई सीमित समीक्षित सहेजा गया सूक्ष्म-विषय समूह नहीं है। अपने स्थानीय लिंक की समीक्षा करें; किसी विषय का अनुमान नहीं लगाया गया।',
  unresolvedNode:
    '{count} अन्य या अपुष्ट पाठ्यक्रम लिंक (समीक्षित सहेजे गए सूक्ष्म-विषय की पंक्तियाँ नहीं)।',
  beyondList:
    '{count} सहेजे गए समीक्षित सूक्ष्म-विषय लिंक सीमित सूची से अधिक हैं। किसी उपसमूह का अनुमान नहीं लगाया गया।',
  linkCounts: '{indexed} इंडेक्स किए लिंक · {unresolved} अपुष्ट अंश लिंक (फ़ाइल अभी जाँची नहीं गई)',
  reviewLinks: '{title} के स्थानीय लिंक की समीक्षा करें',
  prevPage: 'संक्षेप का पिछला पृष्ठ',
  nextPage: 'संक्षेप का अगला पृष्ठ',
  selectedRegion: 'चुनी गई सुर्खी के अध्ययन लिंक',
  selected: 'चुना गया: {title}',
  selectedHelp:
    'मौजूदा स्थानीय लिंक और सटीक अंश की जाँच खोलें। अपने-आप अभ्यास या अध्ययन क्रेडिट नहीं।',
  editionRegion: '{title} के संस्करण की समीक्षा',
  reconfirmed: 'मालिक ने वर्तमान लोड किए गए स्थानीय संस्करण की फिर पुष्टि की · {when}',
  editionPending:
    'संस्करण की फिर पुष्टि लंबित है। मालिक द्वारा लिंक किया गया सहेजा गया ID; वर्तमान ऑण्टोलॉजी संस्करण का फिर सत्यापन नहीं हुआ।',
  editionBlocked:
    'वर्तमान स्रोत, लिंक या ऑण्टोलॉजी की सदस्यता उपलब्ध नहीं है। फिर पुष्टि करने से पहले सहेजी गई सामग्री फिर लोड करें।',
  preview: '{title} के वर्तमान संस्करण का पूर्वावलोकन करें',
  reviewRevoke: '{title} की पुष्टि रद्द करने की समीक्षा करें',
  previewRegion: '{title} का सटीक संस्करण पूर्वावलोकन',
  reviewCurrent: 'वर्तमान लोड किए गए स्थानीय संस्करण की समीक्षा करें',
  sourceSnapshot: 'सहेजा गया स्रोत स्नैपशॉट',
  liveFeed: 'लाइव फ़ीड',
  ownerSnapshot: 'मालिक द्वारा दिया गया स्नैपशॉट',
  generation: 'वर्तमान स्थानीय ऑण्टोलॉजी जनरेशन',
  roster: 'रोस्टर SHA-256',
  lineage: 'वंशावली SHA-256',
  path: 'सटीक प्रस्तावित स्थानीय पथ',
  expiry: 'पूर्वावलोकन की अवधि समाप्त होगी',
  confirmConsent: 'मैंने इस सटीक सहेजे गए स्रोत और स्थानीय ऑण्टोलॉजी पथ की समीक्षा की है।',
  confirm: 'वर्तमान संस्करण की पुष्टि करें',
  revokeRegion: '{title} के संस्करण की पुष्टि रद्द करने की समीक्षा',
  revokeHelp:
    'केवल इस लिंक की सहेजी गई संस्करण पुष्टि हटाएँ। सहेजी गई सुर्खी और पाठ्यक्रम लिंक नहीं बदलेंगे।',
  revokeConsent: 'मैं इस सहेजी गई संस्करण रसीद को रद्द करने की पुष्टि करता हूँ।',
  revoke: 'संस्करण की पुष्टि रद्द करें',
  cancel: 'संस्करण समीक्षा रद्द करें',
  checking: 'सहेजा गया संस्करण प्रमाण जाँचा जा रहा है…',
  editionError:
    'इस अनुरोध का सत्यापन नहीं हो सका। फिर प्रयास करने से पहले अध्ययन संक्षेप फिर लोड करें।',
  editionChanged:
    'संस्करण या सहेजा गया लिंक बदल गया है। फिर समीक्षा करने से पहले अध्ययन संक्षेप फिर लोड करें।',
  editionDisclaimer:
    'केवल स्थानीय संस्करण की पुष्टि: लेख का सत्यापन, आधिकारिक पाठ्यक्रम का दावा, विषय कवरेज या अध्ययन क्रेडिट नहीं।'
}
export const CA_STUDY_BRIEF_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
export type CaStudyBriefKey = keyof typeof en
export function useStudyBriefText(): (
  key: CaStudyBriefKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_STUDY_BRIEF_MESSAGES, locale, key, vars)
}

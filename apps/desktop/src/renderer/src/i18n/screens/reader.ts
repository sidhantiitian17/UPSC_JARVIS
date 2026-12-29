import type { ScreenCatalogue } from './types'

const en = {
  bookmarks: 'Bookmarks',
  localProblem: 'Something went wrong. Is the local service running?',
  differentPage: 'The local engine returned paragraphs from a different page.',
  paragraphFailure: 'Could not load paragraphs. {detail}',
  readingSince: 'Reading since page {page}, paragraph {ordinal} in {title}.',
  cancelSession: 'Cancel session',
  finishSession: 'Finish this session',
  finishHeading: 'Time is up — finish and recall',
  finishHint:
    'End this session at the last paragraph you reached and go straight to the recall gate. Or pick a different paragraph below — nothing ends until you click.',
  finishButton: 'End at page {page}, paragraph {ordinal} and open recall gate',
  sessionSaved: 'Session saved',
  savedPages: 'Pages {start}–{end}, {minutes} min focused. The recall gate is next.',
  sessionQuality: 'Session quality: {quality}',
  qualityFormula: 'Quality = {formula}.',
  pickTopic: 'No syllabus node matched automatically. Pick one:',
  syllabusNode: 'Syllabus node',
  chooseNode: 'Choose a node…',
  saveTag: 'Save tag',
  readingHistory:
    'Reading history: “{title}” has used {count} sources in study sessions. Consider revising what you already read before adding more.',
  pageParagraphs: 'Page {page} paragraphs',
  loadingParagraphs: 'Loading paragraphs for page {page}…',
  retryParagraphs: 'Retry paragraphs',
  readingOnly:
    'Reading only. This scanned book has no readable text, so bookmarks, study sessions, recall questions and progress credit are not available. Use “Make searchable” in the library to read its pages with OCR.',
  noReadableText: 'No readable text on this page (it may be an image).',
  fallbackFinish:
    'Time is up and this page has no paragraph to end on. Finish at page {page}, the last readable page of this session.',
  endAtOnPage: 'Set end bookmark at paragraph {ordinal} of page {page}',
  endAt: 'Set end bookmark at paragraph {ordinal}',
  startAt: 'Set start bookmark at paragraph {ordinal}',
  endHere: 'End here',
  startHere: 'Start here',
  ocrLimits:
    'You can set bookmarks and study from this text. Highlights, exact quotations and practice cards need a PDF with its own text.',
  askAt: 'Ask from paragraph {ordinal}',
  askPassage: 'Ask from this passage',
  annotateAt: 'Annotate paragraph {ordinal}',
  annotate: 'Annotate paragraph',
  recallAt: 'Practice recall from paragraph {ordinal}',
  practiceRecall: 'Practice recall',
  pyqAt: 'Related PYQs from paragraph {ordinal}',
  relatedPyqs: 'Related PYQs',
  pdfFailed: 'Could not open this PDF.',
  pdfFailedDetail: 'Could not open this PDF ({detail}).',
  timerMissing: 'A study session is running but its timer is not.',
  ncertSource: 'Tentative NCERT source',
  ncertCandidate: 'Tentative NCERT candidate (exact local text)',
  ncertCaution:
    'The text matches the local PDF. Its relevance and use by the examiner remain uncertain.',
  ncertSpan: 'Page {page} · {count} checked paragraphs · exact span range {start}–{end}',
  ncertChunk: 'Page {page} · paragraph {ordinal} · containing chunk range {start}–{end}',
  verifiedSource: 'Verified selected source',
  verifiedPassage: 'Verified passage',
  currentAffairsBinding:
    'Saved CA practice binding rechecked at opening, not proof of headline accuracy.',
  ownerMapping:
    'Owner mapping checked at opening; exact local source, not proof of official origin or coverage.',
  citationLocator: 'Page {page} · paragraph {ordinal} · extracted character range {start}–{end}',
  citationNote: 'Exact indexed text and verified PDF edition, not a visual line number.',
  citationUnique: 'Unique on-page text-layer match.',
  citationLineMissing: 'Exact line could not be located on this page. No text was highlighted.',
  citationMatchMissing: 'Verified quote; on-page text match unavailable.',
  citationChecking: 'Checking the exact text layer…',
  scannedOcrSummary: 'Scanned page OCR and transcript',
  lockedLoading: 'Time is up. Reading is locked while the book and end-bookmark controls load.',
  timeUp: 'Time is up',
  lockedHint:
    'Reading is locked. Use the highlighted finish card in the Bookmarks panel to end this session and open the recall gate.',
  pageCanvas: 'Page {page}'
} as const

export type ReaderMessageKey = keyof typeof en

const hi: Record<ReaderMessageKey, string> = {
  bookmarks: 'बुकमार्क',
  localProblem: 'कुछ गड़बड़ हुई। क्या स्थानीय सेवा चल रही है?',
  differentPage: 'स्थानीय सेवा ने किसी दूसरे पृष्ठ के अनुच्छेद भेजे।',
  paragraphFailure: 'अनुच्छेद लोड नहीं हुए। {detail}',
  readingSince: '“{title}” में पृष्ठ {page}, अनुच्छेद {ordinal} से पढ़ रहे हैं।',
  cancelSession: 'सत्र रद्द करें',
  finishSession: 'यह सत्र पूरा करें',
  finishHeading: 'समय पूरा हुआ — सत्र पूरा करें और याद करें',
  finishHint:
    'आखिरी पढ़े गए अनुच्छेद पर सत्र खत्म करें और याद करने की जाँच खोलें। या नीचे दूसरा अनुच्छेद चुनें। आपके क्लिक करने तक सत्र खत्म नहीं होगा।',
  finishButton: 'पृष्ठ {page}, अनुच्छेद {ordinal} पर खत्म करें और याद करने की जाँच खोलें',
  sessionSaved: 'सत्र सहेजा गया',
  savedPages: 'पृष्ठ {start}–{end}, {minutes} मिनट फ़ोकस। अब याद करने की जाँच होगी।',
  sessionQuality: 'सत्र की गुणवत्ता: {quality}',
  qualityFormula: 'गुणवत्ता = {formula}।',
  pickTopic: 'सिलेबस का कोई विषय अपने आप नहीं मिला। एक विषय चुनें:',
  syllabusNode: 'सिलेबस का विषय',
  chooseNode: 'विषय चुनें…',
  saveTag: 'टैग सहेजें',
  readingHistory:
    'पठन इतिहास: “{title}” के अध्ययन सत्रों में {count} स्रोत इस्तेमाल हुए हैं। नया स्रोत जोड़ने से पहले जो पढ़ा है, उसे दोहराएँ।',
  pageParagraphs: 'पृष्ठ {page} के अनुच्छेद',
  loadingParagraphs: 'पृष्ठ {page} के अनुच्छेद लोड हो रहे हैं…',
  retryParagraphs: 'अनुच्छेद फिर से लोड करें',
  readingOnly:
    'केवल पढ़ सकते हैं। इस स्कैन में पढ़ने योग्य टेक्स्ट नहीं है, इसलिए बुकमार्क, अध्ययन सत्र, याद करने के सवाल और प्रगति दर्ज करना उपलब्ध नहीं हैं। OCR से टेक्स्ट पाने के लिए पुस्तकालय में “खोजने योग्य बनाएँ” चुनें।',
  noReadableText: 'इस पृष्ठ पर पढ़ने योग्य टेक्स्ट नहीं है। यह एक तस्वीर हो सकती है।',
  fallbackFinish:
    'समय पूरा हुआ। इस पृष्ठ पर सत्र खत्म करने के लिए कोई अनुच्छेद नहीं है। इस सत्र के आखिरी पढ़ने योग्य पृष्ठ {page} पर खत्म करें।',
  endAtOnPage: 'पृष्ठ {page} के अनुच्छेद {ordinal} पर अंत बुकमार्क लगाएँ',
  endAt: 'अनुच्छेद {ordinal} पर अंत बुकमार्क लगाएँ',
  startAt: 'अनुच्छेद {ordinal} पर शुरू का बुकमार्क लगाएँ',
  endHere: 'यहाँ खत्म करें',
  startHere: 'यहाँ शुरू करें',
  ocrLimits:
    'इस टेक्स्ट से पढ़ सकते हैं और बुकमार्क लगा सकते हैं। हाइलाइट, हूबहू उद्धरण और अभ्यास कार्ड के लिए मूल टेक्स्ट वाला PDF चाहिए।',
  askAt: 'अनुच्छेद {ordinal} से पूछें',
  askPassage: 'इस अंश से पूछें',
  annotateAt: 'अनुच्छेद {ordinal} पर नोट लगाएँ',
  annotate: 'अनुच्छेद पर नोट लगाएँ',
  recallAt: 'अनुच्छेद {ordinal} से याद करने का अभ्यास करें',
  practiceRecall: 'याद करने का अभ्यास',
  pyqAt: 'अनुच्छेद {ordinal} से जुड़े PYQ',
  relatedPyqs: 'संबंधित PYQ',
  pdfFailed: 'यह PDF नहीं खुल सका।',
  pdfFailedDetail: 'यह PDF नहीं खुल सका ({detail})।',
  timerMissing: 'अध्ययन सत्र चल रहा है, लेकिन उसका टाइमर नहीं चल रहा।',
  ncertSource: 'संभावित NCERT स्रोत',
  ncertCandidate: 'संभावित NCERT अंश (स्थानीय पाठ का सटीक मिलान)',
  ncertCaution:
    'पाठ स्थानीय PDF से मेल खाता है। इसकी प्रासंगिकता और परीक्षक द्वारा उपयोग की पुष्टि नहीं हुई है।',
  ncertSpan: 'पृष्ठ {page} · {count} जाँचे गए अनुच्छेद · अंश की सीमा {start}–{end}',
  ncertChunk: 'पृष्ठ {page} · अनुच्छेद {ordinal} · मूल खंड की सीमा {start}–{end}',
  verifiedSource: 'सत्यापित चयनित स्रोत',
  verifiedPassage: 'सत्यापित अंश',
  currentAffairsBinding:
    'खोलते समय सहेजे गए Current Affairs अभ्यास से जुड़ाव दोबारा जाँचा गया। इससे शीर्षक की सटीकता साबित नहीं होती।',
  ownerMapping:
    'यूज़र का जोड़ा स्रोत खोलते समय जाँचा गया। यह ठीक वही स्थानीय स्रोत है, लेकिन इसके आधिकारिक होने या विषय पूरा होने का प्रमाण नहीं है।',
  citationLocator: 'पृष्ठ {page} · अनुच्छेद {ordinal} · निकाले गए अक्षर {start}–{end}',
  citationNote:
    'यह इंडेक्स में दर्ज हूबहू टेक्स्ट और जाँचा गया PDF संस्करण है, दिखने वाली लाइन का नंबर नहीं।',
  citationUnique: 'पृष्ठ के टेक्स्ट में एक ही सटीक मिलान मिला।',
  citationLineMissing: 'इस पृष्ठ पर ठीक वही लाइन नहीं मिली। कोई टेक्स्ट हाइलाइट नहीं किया गया।',
  citationMatchMissing: 'उद्धरण जाँचा गया, लेकिन पृष्ठ के टेक्स्ट में मिलान नहीं मिला।',
  citationChecking: 'मूल टेक्स्ट से सटीक मिलान जाँच रहे हैं…',
  scannedOcrSummary: 'स्कैन पृष्ठ का OCR और निकला टेक्स्ट',
  lockedLoading: 'समय पूरा हुआ। पुस्तक और अंत बुकमार्क के नियंत्रण लोड होने तक पढ़ना रुका है।',
  timeUp: 'समय पूरा हुआ',
  lockedHint:
    'पढ़ना रुका है। यह सत्र पूरा करने और याद करने की जाँच खोलने के लिए बुकमार्क पैनल में हाइलाइट किया गया कार्ड इस्तेमाल करें।',
  pageCanvas: 'पृष्ठ {page}'
}

export const READER_MESSAGES: ScreenCatalogue<ReaderMessageKey> = { en, hi }

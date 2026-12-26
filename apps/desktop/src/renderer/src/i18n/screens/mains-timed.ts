import type { ScreenCatalogue } from './types'

const en = {
  formatError:
    'Could not validate this manifest. Check your entered labels, parts, marks and selection.',
  formatHeading: 'Non-GS paper format preview',
  formatIntro:
    'Manually transcribe only the format of your authorized edition, not question text. This is a private, session-only structural manifest, not an official roster, timed paper or grade. Nothing is saved.',
  formatLabelNote:
    'A label only: no file or URL is opened or verified. Review the actual edition yourself.',
  formatAdd: 'Add question group',
  formatAlternatives: 'My edition contains alternatives within a question group',
  formatAlternativesWarning:
    'This format cannot represent within-group alternatives. Do not enter an inaccurate simplified manifest.',
  formatConsent:
    'I reviewed this exact edition, checked its instructions match the supported format, and entered every required group/part, using only my authorized private material.',
  formatValidate: 'Validate paper format preview',
  formatChecking: 'Checking entered manifest…',
  formatValidated: 'Owner manifest fits the supported format',
  formatConstraints:
    'Arithmetic and selection constraints only. No source authenticity, complete official roster, answer quality, grade or timed attempt is established.',
  formatPaper: 'Paper format',
  formatYear: 'Paper year (2016–2026)',
  formatSource: 'Owner source locator label',
  formatSourceExample: 'e.g. My 2025 paper, instruction page',
  formatValidatedAria: 'Validated owner format',
  formatSociologyRule:
    'Supported Sociology format: enter all eight groups Q1–Q8; A is Q1–Q4, B is Q5–Q8. Each group totals 50 marks. Select Q1 and Q5 plus three other groups with at least one other group from each section.',
  formatEssayRule:
    'Supported Essay template only: enter the actual candidate list from your reviewed edition, not a fixed count. Every candidate is one whole essay of 125 marks in section A or B. Select exactly one from each section (250 selected marks). If your edition differs, do not use this template.',
  formatQualifyingRule:
    'Supported qualifying format: enter every required group and every required part for the chosen edition. Select all groups; marks must total 300. No optional alternatives are supported.',
  formatEssayExample:
    'For this Essay template enter whole, 125 for every candidate. Group IDs identify the actual candidate (Q plus its exact number); no question text or official roster is supplied.',
  formatPartExample:
    'Enter each part on its own line as identifier, marks (for example a, 20). For a question with no subparts use whole, 50 (or the printed marks). Hindi part labels such as क are supported; group IDs use Q plus their exact number.',
  formatAB: 'A or B',
  formatBlank: 'Blank if none',
  formatSelected: 'selected',
  formatNotSelected: 'not selected',
  formatQualHindi: 'Qualifying Hindi',
  formatQualEnglish: 'Qualifying English',
  formatSociologyI: 'Sociology Paper I',
  formatSociologyII: 'Sociology Paper II',
  formatEssay: 'Essay (supported two-section format)',
  formatEntered: 'Entered group {number}',
  formatGroupID: 'Group ID {number}',
  formatSection: 'Section {number}',
  formatPartIDs: 'Part IDs and marks {number}',
  formatSelect: 'Select group {number}',
  formatRemove: 'Remove group {number}',
  formatEntryCount:
    'Entered parseable groups: {valid}/{total}; selected entered marks: {marks}. Not yet validated.',
  formatResultCount:
    '{groups} selected group(s) · {marks} selected marks · {available} entered available marks.',
  formatDuration: 'Nominal duration label: {minutes} minutes. No timer has started.',
  formatMarks: '{marks} marks',
  setLoadError: 'The saved writing set could not load.',
  setUpdateError: 'Could not update your timed set.',
  setHeading: 'Timed writing set',
  setIntro:
    'Choose two or three private bank questions in order. Each starts only when you choose it, with the existing answer timer and self-review. This is not an official paper or a new score.',
  setOpen: 'Open timed writing set',
  setChoose: 'Choose questions for a set',
  setRemove: 'Remove from set',
  setEmpty: 'Save some prompts in your private question bank first.',
  setAdd: 'Add to set',
  setOlder: 'Older prompts',
  setSave: 'Save ordered set',
  setStart: 'Start next set question',
  setResume: 'Resume set answer',
  setDiscard: 'Discard this set',
  setDiscardNote: 'Your separate saved answers and bank questions will stay.',
  setDiscardConfirm: 'Discard set, keep answers',
  setKeep: 'Keep set',
  setPrompts: 'Saved writing prompts',
  setUnavailable: ' · Bank version unavailable',
  setChanged: 'The next bank question changed. Rebuild the set rather than substituting it.',
  setAttemptRemoved: 'A prior set attempt was removed. Rebuild this set to continue.',
  setDraftActive: 'An unrelated draft is active. Finish it before continuing this set.',
  setPicked: 'Your order: {number} of 3 selected',
  setMarks: '{marks} marks',
  setSubmittedCount: '{submitted} of {total} answers submitted',
  setNotStarted: 'not-started',
  setDraft: 'draft',
  setSubmitted: 'submitted',
  setMissing: 'missing'
} as const

export type MainsTimedMessageKey = keyof typeof en

const hi: Record<MainsTimedMessageKey, string> = {
  formatError: 'प्रारूप की पुष्टि नहीं हुई। दर्ज किए गए नाम, भाग, अंक और चयन जाँचें।',
  formatHeading: 'Non-GS पेपर प्रारूप का पूर्वावलोकन',
  formatIntro:
    'अपने अधिकृत संस्करण का केवल प्रारूप स्वयं दर्ज करें, प्रश्नों का पाठ नहीं। यह इसी सत्र की निजी संरचनात्मक सूची है, आधिकारिक प्रश्नसूची, समयबद्ध पेपर या ग्रेड नहीं। कुछ सहेजा नहीं जाता।',
  formatLabelNote:
    'यह केवल नाम है: कोई फ़ाइल या URL खोला या सत्यापित नहीं किया जाता। वास्तविक संस्करण स्वयं देखें।',
  formatAdd: 'प्रश्न समूह जोड़ें',
  formatAlternatives: 'मेरे संस्करण में एक प्रश्न समूह के भीतर विकल्प हैं',
  formatAlternativesWarning:
    'यह प्रारूप एक समूह के भीतर विकल्प नहीं दिखा सकता। गलत सरलीकृत प्रारूप दर्ज न करें।',
  formatConsent:
    'मैंने इसी संस्करण की समीक्षा की है, निर्देशों का समर्थित प्रारूप से मेल जाँचा है और केवल अपनी अधिकृत निजी सामग्री से हर आवश्यक समूह/भाग दर्ज किया है।',
  formatValidate: 'पेपर प्रारूप की जाँच करें',
  formatChecking: 'दर्ज प्रारूप की जाँच हो रही है…',
  formatValidated: 'आपका प्रारूप समर्थित नियमों से मेल खाता है',
  formatConstraints:
    'केवल अंकगणित और चयन नियमों की जाँच हुई है। स्रोत की प्रामाणिकता, पूरी आधिकारिक प्रश्नसूची, उत्तर की गुणवत्ता, ग्रेड या समयबद्ध प्रयास की पुष्टि नहीं हुई।',
  formatPaper: 'पेपर का प्रारूप',
  formatYear: 'पेपर का वर्ष (2016–2026)',
  formatSource: 'स्रोत का निजी नाम',
  formatSourceExample: 'जैसे मेरा 2025 का पेपर, निर्देश पृष्ठ',
  formatValidatedAria: 'पुष्टि किया गया निजी प्रारूप',
  formatSociologyRule:
    'समर्थित Sociology प्रारूप: सभी आठ समूह Q1–Q8 दर्ज करें; सेक्शन A में Q1–Q4, B में Q5–Q8। हर समूह कुल 50 अंक का है। Q1 और Q5 के साथ तीन और समूह चुनें, जिनमें हर सेक्शन से कम से कम एक अतिरिक्त समूह हो।',
  formatEssayRule:
    'केवल समर्थित Essay प्रारूप: अपने जाँचे हुए संस्करण में दिए गए विकल्पों की वास्तविक सूची दर्ज करें, कोई तय संख्या नहीं। हर विकल्प सेक्शन A या B में 125 अंक का एक पूरा निबंध है। हर सेक्शन से ठीक एक चुनें (कुल 250 चयनित अंक)। संस्करण अलग हो तो यह प्रारूप न अपनाएँ।',
  formatQualifyingRule:
    'समर्थित क्वालिफाइंग प्रारूप: चुने हुए संस्करण का हर आवश्यक समूह और भाग दर्ज करें। सभी समूह चुनें; अंक कुल 300 होने चाहिए। वैकल्पिक प्रश्न समर्थित नहीं हैं।',
  formatEssayExample:
    'इस Essay प्रारूप में हर विकल्प के लिए whole, 125 दर्ज करें। समूह ID असली विकल्प की पहचान करती है (Q और उसका सही क्रमांक); कोई प्रश्न-पाठ या आधिकारिक प्रश्नसूची नहीं दी जाती।',
  formatPartExample:
    'हर भाग अलग पंक्ति में ID, अंक (जैसे a, 20) के रूप में दर्ज करें। उपभाग न हों तो whole, 50 (या मुद्रित अंक) लिखें। क जैसे हिंदी भाग-नाम समर्थित हैं; समूह ID में Q और सटीक क्रमांक रखें।',
  formatAB: 'A या B',
  formatBlank: 'न हो तो खाली छोड़ें',
  formatSelected: 'चुना गया',
  formatNotSelected: 'नहीं चुना गया',
  formatQualHindi: 'क्वालिफाइंग हिंदी',
  formatQualEnglish: 'क्वालिफाइंग English',
  formatSociologyI: 'Sociology पेपर I',
  formatSociologyII: 'Sociology पेपर II',
  formatEssay: 'Essay (समर्थित दो-सेक्शन प्रारूप)',
  formatEntered: 'दर्ज समूह {number}',
  formatGroupID: 'समूह {number} की ID',
  formatSection: 'सेक्शन {number}',
  formatPartIDs: 'समूह {number} के भागों की ID और अंक',
  formatSelect: 'समूह {number} चुनें',
  formatRemove: 'समूह {number} हटाएँ',
  formatEntryCount:
    'पढ़े जा सकने वाले दर्ज समूह: {valid}/{total}; चुने हुए दर्ज अंक: {marks}। अभी जाँच नहीं हुई।',
  formatResultCount: '{groups} चुने हुए समूह · {marks} चुने हुए अंक · {available} दर्ज उपलब्ध अंक।',
  formatDuration: 'बताई गई अवधि: {minutes} मिनट। कोई टाइमर शुरू नहीं हुआ।',
  formatMarks: '{marks} अंक',
  setLoadError: 'सहेजा गया लेखन सेट लोड नहीं हो सका।',
  setUpdateError: 'समयबद्ध सेट में बदलाव नहीं हो सका।',
  setHeading: 'समयबद्ध लेखन सेट',
  setIntro:
    'निजी बैंक से दो या तीन प्रश्न क्रम से चुनें। हर प्रश्न आपके चुनने पर ही शुरू होता है, मौजूदा उत्तर टाइमर और स्व-मूल्यांकन के साथ। यह आधिकारिक पेपर या नया स्कोर नहीं है।',
  setOpen: 'समयबद्ध लेखन सेट खोलें',
  setChoose: 'सेट के लिए प्रश्न चुनें',
  setRemove: 'सेट से हटाएँ',
  setEmpty: 'पहले अपने निजी प्रश्न बैंक में कुछ प्रश्न सहेजें।',
  setAdd: 'सेट में जोड़ें',
  setOlder: 'पुराने प्रश्न',
  setSave: 'क्रमबद्ध सेट सहेजें',
  setStart: 'सेट का अगला प्रश्न शुरू करें',
  setResume: 'सेट का उत्तर फिर खोलें',
  setDiscard: 'यह सेट हटाएँ',
  setDiscardNote: 'आपके अलग सहेजे गए उत्तर और बैंक के प्रश्न सुरक्षित रहेंगे।',
  setDiscardConfirm: 'सेट हटाएँ, उत्तर रखें',
  setKeep: 'सेट रखें',
  setPrompts: 'सहेजे गए लेखन प्रश्न',
  setUnavailable: ' · बैंक संस्करण उपलब्ध नहीं',
  setChanged: 'बैंक का अगला प्रश्न बदल गया है। उसकी जगह दूसरा प्रश्न रखने के बजाय सेट फिर बनाएँ।',
  setAttemptRemoved: 'सेट का पिछला प्रयास हटा दिया गया था। आगे बढ़ने के लिए सेट फिर बनाएँ।',
  setDraftActive: 'दूसरे प्रश्न का ड्राफ्ट सक्रिय है। यह सेट जारी रखने से पहले उसे पूरा करें।',
  setPicked: 'आपका क्रम: 3 में से {number} चुने गए',
  setMarks: '{marks} अंक',
  setSubmittedCount: '{total} में से {submitted} उत्तर जमा हुए',
  setNotStarted: 'शुरू नहीं हुआ',
  setDraft: 'ड्राफ्ट',
  setSubmitted: 'जमा किया',
  setMissing: 'उपलब्ध नहीं'
}

export const MAINS_TIMED_MESSAGES: ScreenCatalogue<MainsTimedMessageKey> = { en, hi }

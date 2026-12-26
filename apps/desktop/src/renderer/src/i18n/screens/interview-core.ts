import type { ScreenCatalogue } from './types'

const en = {
  room: 'Interview Room',
  devicesDefault:
    'No microphone or camera is used by default. Start text practice to type or optionally record a private spoken answer.',
  practiceDisclaimer:
    'Original practice questions, not predictions. Topics and drafts stay private unless you explicitly save an answer for review. AI review needs a separate action. Leaving clears unsaved practice, not saved answers.',
  draft: 'Private answer draft',
  selfCheck:
    'Self-check: Did you answer directly, give one concrete example, and acknowledge a limitation?',
  next: 'Next question (clears draft)',
  finish: 'Finish and clear',
  chooseTopics: 'Choose your practice topics',
  daf: 'Optional DAF topics. Use short themes, not your name, address or application number.',
  panelStyle: 'Panel style',
  startText: 'Start text practice',
  cleared: 'Practice cleared.',
  checklist: 'Optional setup checklist',
  quietSpot: 'Choose a quiet spot and put the question screen at eye level.',
  light: 'If practicing on camera elsewhere, check that your face is well lit.',
  clothes: 'If rehearsing in interview clothes, check comfort and freedom to sit upright.',
  leaveAdaptive: 'Leave adaptive panel (clears transcript)',
  openAdaptive: 'Open adaptive two-way panel',
  questionNumber: 'Question {current} of {total}',
  topic: 'Topic:',
  home: 'Home area',
  education: 'Education or work',
  hobby: 'Hobby or interest',
  service: 'Public service interest',
  friendly: 'Conversational',
  probing: 'Probing',
  rapid: 'Rapid-fire',
  stern: 'Stern',
  coachingReport: 'Coaching report',
  delivery: 'Delivery',
  clearCamera: 'Clear camera results',
  contentPractice: 'Content · separate practice score',
  emptyContent: 'Type a draft or analyse a recording to review content.',
  cameraTime:
    'Time from camera start · running percentages · head angles (yaw/pitch/roll). Hand movement includes gestures.',
  cameraUnavailable: 'Camera unavailable · stop a calibrated camera to include samples.',
  nextAttempt: 'Next attempt:',
  shortOpening: 'Try a shorter opening with fewer gaps.',
  slowDown: 'Slow down between key points.',
  filler: 'Replace a possible filler with a silent breath.',
  lens: 'Look back at the lens when finishing a point.',
  shoulders: 'Reset your shoulders between points.',
  audioUnavailable:
    'Audio unavailable · opt into local analysis and stop recording to include speech.',
  rehearse: 'Rehearse aloud, then check that your first sentence answers the question directly.',
  unavailable: 'unavailable',
  practiceScore: 'Practice score: {score}',
  deliveryScore:
    'Delivery only · equal average of {number} checks (check range {low}–{high}). Practice targets, not content evaluation.',
  wholeRecording:
    'Whole recording: {wpm} words/min (target 100–160), {fillers} possible fillers (target 0). Each target met earns 100, otherwise 0. Context only: {pauses} pauses, pitch spread {pitch}.',
  cameraChecks: 'Camera checks: {lens}% lens alignment, {upright}% upright across visible samples.',
  timeline: 'Camera timeline · last {count} samples',
  frame:
    '{seconds} s · lens {lens}% · upright {upright}% · hands {hands} · {yaw}°/{pitch}°/{roll}°',
  checked_study: 'Checked study',
  pyq_mistakes: 'PYQ mistakes',
  due_reviews: 'Due review cards (current queue)',
  mains_submissions: 'Mains submissions',
  reviewed_ca:
    'Owner-marked reviewed CA headlines (retained reading window; not quiz/article accuracy)',
  adaptiveAria: 'Adaptive interview panel',
  transcriptAria: 'Private interview transcript',
  metadataAria: 'Exact next model topic and angle',
  signalCounts: 'Exact topic signal counts',
  signalExplanation:
    'Local candidate records: recent 28-day study, mistakes and submissions; due reviews use the current queue. CA candidates are owner-marked reviews from the retained reading window; only exact current-edition link/receipt matches within 28 days map to topics. They are not article truth or quiz accuracy. Signals count distinct source identities, can overlap across topics, and are not proof of mastery or correctness.',
  adaptiveIntro:
    'Up to ten question-and-answer turns. Scripted follow-ups respond to answer phrasing (examples, evidence and counterarguments), not semantic accuracy. Original practice, not an actual UPSC panel or a score. Drafts and transcript are not saved.',
  typedOnly:
    'Typed answer only. Omit personal contact details, URLs and identifier numbers; this cannot detect every kind of private information. Optional question speech uses a separately approved configured route; microphone input is not connected.',
  approveTurn:
    'I approve sending exactly this turn, shown history, topic label and signal counts, and follow-up angle to the configured model. This does not authorize future turns.',
  noContext:
    'No current context receipt. Restart and load the local study context before using this provider, even for general practice.',
  chooseGeneral:
    'Choose up to three recorded topics, rotated every three questions, or explicitly select general practice.',
  notConnected:
    'Not connected. No model request will be sent; choose scripted practice explicitly.',
  complete: 'Practice complete. Review your private transcript; no grade or credit assigned.',
  rosterUnavailable: 'Current reviewed roster is unavailable. Use general practice only.',
  privacyCleared: 'Private interview panel cleared pending privacy verification.',
  generalLocal: 'General local practice, without tracked topic personalization',
  noSignals: 'No mapped study signals available for this snapshot.',
  currentAndHistory: 'Current question and answers to send',
  clearTranscript: 'Finish and clear private transcript',
  optionalModel: 'Optional model-generated follow-up',
  adaptiveHeading: 'Adaptive two-way interview panel',
  reviewExact: 'Review exact next model request',
  noTopicSignals: 'Topic signals: none (general).',
  denominators: 'Evidence mapping denominators',
  checkModel: 'Check configured panel model',
  loadSignals: 'Load recent study signals',
  privatePanelDraft: 'Your private panel answer',
  sendTurn: 'Send approved panel turn',
  cancelResponse: 'Cancel pending response',
  submittedAnswer: 'Your submitted answer',
  startAdaptive: 'Start adaptive panel',
  ownerSelected: 'Owner-selected topic practice',
  generalMode: 'General practice, no tracked personalization',
  scripted: 'Scripted panel',
  offlineScript: 'Offline scripted panel',
  submitFinal: 'Submit final answer (local)',
  submitScript: 'Submit & continue scripted panel',
  nullGeneral: 'null (general)',
  waitingCancelled: 'Waiting for cancelled request to settle…',
  working: 'Working on the explicit request…',
  omitted: '{count} additional topics omitted from the bounded list.',
  mapped: '{label}: {mapped}/{observed} mapped, {unmapped} unmapped',
  submittedCount: '· {done}/{total} submitted answers',
  modelPanel: 'Model panel: {role}',
  configuredPanel: 'Configured model panel (role: {role})',
  modelRoute:
    'Configured model: {model} · endpoint: {endpoint}. Configuration does not prove the model is reachable. A local router may forward externally.',
  disclosure:
    'The model receives the selected topic label, ID and signal counts (or null for general practice), follow-up angle, current question and answer, and {history} most recent submitted Q&A pairs. Route and context revisions authorize the local request but are not sent to the model. The configured local provider may forward this material elsewhere. No raw PDFs or notes are retrieved. Owner-entered topic labels and answers may contain sensitive information; review all disclosed fields before sending.',
  topicId: 'Topic ID:',
  topicLabel: 'Topic label:',
  angle: 'Follow-up angle:',
  modelRefused:
    'Model answer unavailable or refused. Your answer is still a draft. Retry explicitly, or choose the scripted panel.',
  configFailed:
    'Could not check this local configuration. You can still choose general scripted practice.',
  noAdvance: 'Could not advance this session. No answer submitted.',
  chooseValid: 'Choose a valid current study topic or general practice.',
  cancelledNotice:
    'Response cancelled locally; the approved provider request may still finish. Wait before sending another turn.'
} as const

export type InterviewCoreKey = keyof typeof en

const hi: Record<InterviewCoreKey, string> = {
  room: 'साक्षात्कार कक्ष',
  devicesDefault:
    'माइक्रोफ़ोन या कैमरा डिफ़ॉल्ट रूप से उपयोग नहीं होता। लिखने या वैकल्पिक निजी बोलकर उत्तर रिकॉर्ड करने के लिए पाठ्य अभ्यास शुरू करें।',
  practiceDisclaimer:
    'मौलिक अभ्यास प्रश्न हैं, भविष्यवाणी नहीं। समीक्षा के लिए उत्तर स्पष्ट रूप से सहेजने तक विषय और मसौदे निजी रहते हैं। AI समीक्षा के लिए अलग कार्रवाई चाहिए। बाहर जाने पर असहेजा अभ्यास मिटता है, सहेजे उत्तर नहीं।',
  draft: 'निजी उत्तर का मसौदा',
  selfCheck: 'स्वयं जाँचें: क्या सीधे उत्तर दिया, एक ठोस उदाहरण दिया और एक सीमा स्वीकार की?',
  next: 'अगला प्रश्न (मसौदा मिटेगा)',
  finish: 'समाप्त करें और मिटाएँ',
  chooseTopics: 'अपने अभ्यास विषय चुनें',
  daf: 'वैकल्पिक DAF विषय। छोटे विषय लिखें, नाम, पता या आवेदन संख्या नहीं।',
  panelStyle: 'पैनल शैली',
  startText: 'पाठ्य अभ्यास शुरू करें',
  cleared: 'अभ्यास मिटा दिया गया।',
  checklist: 'वैकल्पिक तैयारी सूची',
  quietSpot: 'शांत जगह चुनें और प्रश्न स्क्रीन आँखों के स्तर पर रखें।',
  light: 'यदि कहीं और कैमरे पर अभ्यास कर रहे हैं, तो चेहरे पर पर्याप्त रोशनी जाँचें।',
  clothes:
    'यदि साक्षात्कार के कपड़ों में अभ्यास कर रहे हैं, तो आराम और सीधे बैठने की सुविधा जाँचें।',
  leaveAdaptive: 'अनुकूलनशील पैनल छोड़ें (प्रतिलेख मिटेगा)',
  openAdaptive: 'अनुकूलनशील द्विदिश पैनल खोलें',
  questionNumber: 'प्रश्न {current} / {total}',
  topic: 'विषय:',
  home: 'गृह क्षेत्र',
  education: 'शिक्षा या कार्य',
  hobby: 'शौक या रुचि',
  service: 'लोकसेवा में रुचि',
  friendly: 'संवादात्मक',
  probing: 'गहराई से पूछताछ',
  rapid: 'तेज़ प्रश्न',
  stern: 'कठोर',
  coachingReport: 'अभ्यास मार्गदर्शन रिपोर्ट',
  delivery: 'प्रस्तुति',
  clearCamera: 'कैमरा परिणाम मिटाएँ',
  contentPractice: 'विषयवस्तु · अलग अभ्यास स्कोर',
  emptyContent: 'विषयवस्तु समीक्षा के लिए मसौदा लिखें या रिकॉर्डिंग का विश्लेषण करें।',
  cameraTime:
    'कैमरा आरंभ से समय · चलते प्रतिशत · सिर के कोण (yaw/pitch/roll)। हाथों की गति में इशारे शामिल हैं।',
  cameraUnavailable: 'कैमरा उपलब्ध नहीं · नमूने शामिल करने के लिए कैलिब्रेटेड कैमरा रोकें।',
  nextAttempt: 'अगला प्रयास:',
  shortOpening: 'कम विराम के साथ छोटा आरंभ करें।',
  slowDown: 'मुख्य बिंदुओं के बीच धीमे बोलें।',
  filler: 'संभावित भराव शब्द की जगह शांत साँस लें।',
  lens: 'बिंदु पूरा करते समय कैमरे के लेंस की ओर देखें।',
  shoulders: 'बिंदुओं के बीच कंधे सहज करें।',
  audioUnavailable:
    'ऑडियो उपलब्ध नहीं · वाणी शामिल करने के लिए स्थानीय विश्लेषण चुनें और रिकॉर्डिंग रोकें।',
  rehearse: 'बोलकर अभ्यास करें, फिर जाँचें कि पहला वाक्य सीधे प्रश्न का उत्तर देता है।',
  unavailable: 'अनुपलब्ध',
  practiceScore: 'अभ्यास स्कोर: {score}',
  deliveryScore:
    'केवल प्रस्तुति · {number} जाँचों का समान औसत (जाँच सीमा {low}–{high})। अभ्यास लक्ष्य हैं, विषयवस्तु मूल्यांकन नहीं।',
  wholeRecording:
    'पूरी रिकॉर्डिंग: {wpm} words/min (लक्ष्य 100–160), {fillers} संभावित भराव शब्द (लक्ष्य 0)। हर पूरा लक्ष्य 100, अन्यथा 0। केवल संदर्भ: {pauses} विराम, पिच फैलाव {pitch}।',
  cameraChecks: 'कैमरा जाँच: दिखे नमूनों में {lens}% लेंस संरेखण, {upright}% सीधे बैठे।',
  timeline: 'कैमरा समयरेखा · अंतिम {count} नमूने',
  frame: '{seconds} s · लेंस {lens}% · सीधे {upright}% · हाथ {hands} · {yaw}°/{pitch}°/{roll}°',
  checked_study: 'जाँचा गया अध्ययन',
  pyq_mistakes: 'PYQ गलतियाँ',
  due_reviews: 'देय रिव्यू कार्ड (वर्तमान कतार)',
  mains_submissions: 'Mains प्रस्तुतियाँ',
  reviewed_ca:
    'आपके द्वारा समीक्षित चिह्नित CA शीर्षक (सहेजी पठन अवधि; क्विज़/लेख की शुद्धता नहीं)',
  adaptiveAria: 'अनुकूलनशील साक्षात्कार पैनल',
  transcriptAria: 'निजी साक्षात्कार प्रतिलेख',
  metadataAria: 'अगले मॉडल का सटीक विषय और दृष्टिकोण',
  signalCounts: 'विषय के सटीक संकेतों की संख्या',
  signalExplanation:
    'स्थानीय उम्मीदवार रिकॉर्ड: हाल के 28 दिनों का अध्ययन, गलतियाँ और प्रस्तुतियाँ; देय रिव्यू वर्तमान कतार से हैं। CA उम्मीदवार सहेजी पठन अवधि से आपके समीक्षित चिह्न हैं; केवल 28 दिनों में सटीक वर्तमान संस्करण के लिंक/रसीद मेल विषयों से जुड़ते हैं। ये लेख की सत्यता या क्विज़ की शुद्धता नहीं हैं। संकेत अलग स्रोत पहचानों को गिनते हैं, विषयों में दोहर सकते हैं, और महारत या शुद्धता का प्रमाण नहीं हैं।',
  adaptiveIntro:
    'अधिकतम दस प्रश्न-उत्तर टर्न। स्क्रिप्टेड पूरक प्रश्न उत्तर की भाषा (उदाहरण, प्रमाण और प्रतितर्क) पर आधारित हैं, अर्थ की शुद्धता पर नहीं। यह मौलिक अभ्यास है, असली UPSC पैनल या स्कोर नहीं। मसौदे और प्रतिलेख सहेजे नहीं जाते।',
  typedOnly:
    'केवल टाइप किया उत्तर। निजी संपर्क विवरण, URLs और पहचान संख्याएँ छोड़ें; यह हर तरह की निजी जानकारी नहीं पहचान सकता। वैकल्पिक प्रश्न वाणी अलग से स्वीकृत कॉन्फ़िगर किए मार्ग का उपयोग करती है; माइक्रोफ़ोन इनपुट जुड़ा नहीं है।',
  approveTurn:
    'मैं केवल यही टर्न, दिखाया इतिहास, विषय का लेबल और संकेतों की संख्या, तथा पूरक प्रश्न का दृष्टिकोण कॉन्फ़िगर किए मॉडल को भेजने की स्वीकृति देता हूँ। इससे आने वाले टर्न अधिकृत नहीं होते।',
  noContext:
    'वर्तमान संदर्भ रसीद नहीं है। सामान्य अभ्यास के लिए भी इस प्रदाता का उपयोग करने से पहले फिर शुरू करें और स्थानीय अध्ययन संदर्भ लोड करें।',
  chooseGeneral:
    'अधिकतम तीन दर्ज विषय चुनें, हर तीन प्रश्न पर विषय बदलेगा; या स्पष्ट रूप से सामान्य अभ्यास चुनें।',
  notConnected:
    'कनेक्ट नहीं है। कोई मॉडल अनुरोध नहीं भेजा जाएगा; स्पष्ट रूप से स्क्रिप्टेड अभ्यास चुनें।',
  complete: 'अभ्यास पूरा। निजी प्रतिलेख की समीक्षा करें; कोई ग्रेड या क्रेडिट नहीं दिया गया।',
  rosterUnavailable: 'वर्तमान समीक्षित सूची उपलब्ध नहीं है। केवल सामान्य अभ्यास करें।',
  privacyCleared: 'गोपनीयता सत्यापन लंबित होने के कारण निजी साक्षात्कार पैनल साफ़ किया गया।',
  generalLocal: 'सामान्य स्थानीय अभ्यास, ट्रैक किए विषयों से वैयक्तिकरण के बिना',
  noSignals: 'इस स्नैपशॉट के लिए विषय से जुड़े अध्ययन संकेत उपलब्ध नहीं हैं।',
  currentAndHistory: 'भेजे जाने वाले वर्तमान प्रश्न और उत्तर',
  clearTranscript: 'समाप्त करें और निजी प्रतिलेख मिटाएँ',
  optionalModel: 'वैकल्पिक मॉडल-निर्मित पूरक प्रश्न',
  adaptiveHeading: 'अनुकूलनशील द्विदिश साक्षात्कार पैनल',
  reviewExact: 'अगले मॉडल अनुरोध की सटीक समीक्षा करें',
  noTopicSignals: 'विषय संकेत: कोई नहीं (सामान्य)।',
  denominators: 'प्रमाण मानचित्रण के हर',
  checkModel: 'कॉन्फ़िगर किया पैनल मॉडल जाँचें',
  loadSignals: 'हाल के अध्ययन संकेत लोड करें',
  privatePanelDraft: 'आपका निजी पैनल उत्तर',
  sendTurn: 'स्वीकृत पैनल टर्न भेजें',
  cancelResponse: 'लंबित प्रतिक्रिया रद्द करें',
  submittedAnswer: 'आपका प्रस्तुत उत्तर',
  startAdaptive: 'अनुकूलनशील पैनल शुरू करें',
  ownerSelected: 'आपके चुने विषय का अभ्यास',
  generalMode: 'सामान्य अभ्यास, ट्रैक किए डेटा से वैयक्तिकरण नहीं',
  scripted: 'स्क्रिप्टेड पैनल',
  offlineScript: 'ऑफ़लाइन स्क्रिप्टेड पैनल',
  submitFinal: 'अंतिम उत्तर प्रस्तुत करें (स्थानीय)',
  submitScript: 'उत्तर प्रस्तुत करें और स्क्रिप्टेड पैनल जारी रखें',
  nullGeneral: 'null (सामान्य)',
  waitingCancelled: 'रद्द किए अनुरोध के समाप्त होने की प्रतीक्षा…',
  working: 'स्पष्ट अनुरोध पर काम हो रहा है…',
  omitted: 'सीमित सूची से {count} अतिरिक्त विषय छोड़े गए।',
  mapped: '{label}: {mapped}/{observed} विषय से जुड़े, {unmapped} नहीं जुड़े',
  submittedCount: '· {done}/{total} प्रस्तुत उत्तर',
  modelPanel: 'मॉडल पैनल: {role}',
  configuredPanel: 'कॉन्फ़िगर मॉडल पैनल (भूमिका: {role})',
  modelRoute:
    'कॉन्फ़िगर मॉडल: {model} · एंडपॉइंट: {endpoint}। कॉन्फ़िगरेशन से मॉडल तक पहुँच सिद्ध नहीं होती। स्थानीय राउटर अनुरोध बाहरी सेवा को भेज सकता है।',
  disclosure:
    'मॉडल को चुने विषय का लेबल, ID और संकेतों की संख्या (सामान्य अभ्यास में null), पूरक प्रश्न का दृष्टिकोण, वर्तमान प्रश्न और उत्तर, तथा नवीनतम {history} प्रस्तुत प्रश्न-उत्तर जोड़े मिलते हैं। मार्ग और संदर्भ संशोधन स्थानीय अनुरोध को अधिकृत करते हैं, लेकिन मॉडल को नहीं भेजे जाते। कॉन्फ़िगर स्थानीय प्रदाता इस सामग्री को अन्यत्र भेज सकता है। मूल PDF या नोट्स प्राप्त नहीं किए जाते। आपके दर्ज विषय लेबल और उत्तर में संवेदनशील जानकारी हो सकती है; भेजने से पहले सभी प्रकट फ़ील्ड की समीक्षा करें।',
  topicId: 'विषय ID:',
  topicLabel: 'विषय लेबल:',
  angle: 'पूरक प्रश्न का दृष्टिकोण:',
  modelRefused:
    'मॉडल उत्तर उपलब्ध नहीं या अस्वीकार हुआ। आपका उत्तर अभी मसौदा है। स्पष्ट रूप से फिर प्रयास करें या स्क्रिप्टेड पैनल चुनें।',
  configFailed:
    'स्थानीय कॉन्फ़िगरेशन की जाँच नहीं हो सकी। आप अभी भी सामान्य स्क्रिप्टेड अभ्यास चुन सकते हैं।',
  noAdvance: 'इस सत्र को आगे नहीं बढ़ाया जा सका। कोई उत्तर प्रस्तुत नहीं हुआ।',
  chooseValid: 'मान्य वर्तमान अध्ययन विषय या सामान्य अभ्यास चुनें।',
  cancelledNotice:
    'प्रतिक्रिया स्थानीय रूप से रद्द हुई; स्वीकृत प्रदाता अनुरोध फिर भी पूरा हो सकता है। अगला टर्न भेजने से पहले प्रतीक्षा करें।'
}

export const INTERVIEW_CORE_MESSAGES: ScreenCatalogue<InterviewCoreKey> = { en, hi }

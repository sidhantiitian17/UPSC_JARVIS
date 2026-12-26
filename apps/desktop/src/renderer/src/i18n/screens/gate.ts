import type { ScreenCatalogue } from './types'

const en = {
  dialogAria: 'Recall gate',
  heading: 'Recall gate',
  questionProgress: 'Question {current} of {total}',
  loading: 'Building your recall questions…',
  genericError: 'Something went wrong. Is the local service running?',
  noQuestionsLeft: 'No questions are left in this gate.',
  resumedSingle: '{count} previously submitted answer stays saved.',
  resumedPlural: '{count} previously submitted answers stay saved.',
  savedAnswersAria: 'Saved gate answers',
  legacyPracticeText:
    'Your saved answers are kept, but the original answer keys were not source checked. Finish this session as practice without grading more answers.',
  changedEvidenceText:
    'The original question set changed. Saved answers remain, but this can only finish as practice.',
  allSavedText:
    'All remaining questions have saved answers. Scoring uses those answers as submitted.',
  finishSavedPractice: 'Finish saved practice',
  scoreSavedAnswers: 'Score saved answers',
  skipThisGate: 'Skip this gate',
  close: 'Close',
  mixAria: 'How this check counts',
  mixReadLine: '{total} questions from the pages you just read: scored, pass mark 70%.',
  mixDueLine:
    'Up to {due} due cards interleaved between scored questions: optional, count only for spaced review.',
  mixAppSingle: '{count} application question at the end: practice, not scored.',
  mixAppPlural: '{count} application questions at the end: practice, not scored.',
  reportedOneNote:
    'The reported question is left out and the rest is still scored. Reporting another one makes this gate practice only.',
  fallbackWarning:
    'This quiz includes questions built offline from source-text blanks, without sending study text to online providers. It checks recall of the text, not factual or conceptual mastery.',
  changedRemainingNote:
    'The original question set changed. The remaining questions are practice only.',
  shortRangeNote:
    'Fewer than 10 source-checked questions are available. You can practice, but this quiz will not earn XP, coverage or review cards.',
  questionAria: 'Question',
  interleavedLabel: 'Review question from earlier reading',
  optionsAria: 'Options',
  howSureAria: 'How sure are you?',
  howSureLabel: 'How sure are you?',
  confGreen: 'Green',
  confGreenHint: 'sure',
  confAmber: 'Amber',
  confAmberHint: '50-50',
  confRed: 'Red',
  confRedHint: 'guess',
  verdictCorrect: '✓ Correct',
  verdictIncorrect: '✕ Incorrect. Correct answer: {answer}',
  sourceFooter: 'Source: page {page}, paragraph {paragraph}',
  sourceUnavailable: 'Source page unavailable.',
  seeResult: 'See result',
  nextQuestion: 'Next question',
  reportBadQuestion: 'Report bad question',
  emergencySkip: 'Emergency skip',
  reportAfterWrongNote:
    'A report now leaves this question out, but its saved answer still counts when the pass is decided.',
  seeScoredResult: 'See scored result',
  scoring: 'Scoring…',
  resultAria: 'Gate result',
  savedPracticeHeading: 'Saved practice',
  practiceOnlyHeading: 'Practice only',
  historicalHeading: 'Historical result',
  passedHeading: 'Passed',
  notPassedHeading: 'Not passed',
  noNewRewards: 'No new XP, coverage or review cards.',
  xpAwarded: '+{xp} XP for source-text recall.',
  coverageAddedFor: 'Coverage added for:',
  coverageUnchanged: 'Coverage did not increase.',
  revisitPages: 'Revisit these source pages, then try again:',
  openInReader: 'Open in reader',
  openSourceBook: 'Open source book'
} as const

export type GateMessageKey = keyof typeof en

const hi: Record<GateMessageKey, string> = {
  dialogAria: 'स्मरण जाँच',
  heading: 'स्मरण जाँच',
  questionProgress: 'प्रश्न {current} / {total}',
  loading: 'आपके स्मरण प्रश्न तैयार हो रहे हैं…',
  genericError: 'कुछ गड़बड़ हुई। क्या स्थानीय सेवा चल रही है?',
  noQuestionsLeft: 'इस जाँच में कोई प्रश्न शेष नहीं है।',
  resumedSingle: 'पहले से दर्ज {count} उत्तर सुरक्षित है।',
  resumedPlural: 'पहले से दर्ज {count} उत्तर सुरक्षित हैं।',
  savedAnswersAria: 'सहेजे गए जाँच उत्तर',
  legacyPracticeText:
    'आपके सहेजे गए उत्तर सुरक्षित हैं, पर मूल उत्तर कुंजियों की स्रोत जाँच नहीं हुई थी। इस सत्र को बिना स्कोर किए अभ्यास के रूप में पूरा करें।',
  changedEvidenceText:
    'मूल प्रश्न सेट बदल गया है। सहेजे गए उत्तर सुरक्षित हैं, पर यह केवल अभ्यास के रूप में पूरा हो सकता है।',
  allSavedText: 'शेष सभी प्रश्नों के उत्तर सहेजे हुए हैं। उन्हीं उत्तरों के आधार पर स्कोरिंग होगी।',
  finishSavedPractice: 'सहेजा गया अभ्यास पूरा करें',
  scoreSavedAnswers: 'सहेजे गए उत्तरों का स्कोर देखें',
  skipThisGate: 'यह जाँच छोड़ें',
  close: 'बंद करें',
  mixAria: 'इस जाँच की गणना कैसे होती है',
  mixReadLine: 'अभी पढ़े गए पृष्ठों से {total} प्रश्न: स्कोर किए जाते हैं, उत्तीर्ण अंक 70%।',
  mixDueLine:
    'स्कोर वाले प्रश्नों के बीच {due} तक दोहराव कार्ड: वैकल्पिक, केवल spaced review के लिए।',
  mixAppSingle: 'अंत में {count} अनुप्रयोग प्रश्न: अभ्यास, स्कोर नहीं होता।',
  mixAppPlural: 'अंत में {count} अनुप्रयोग प्रश्न: अभ्यास, स्कोर नहीं होता।',
  reportedOneNote:
    'रिपोर्ट किया गया प्रश्न बाहर रखा गया है और बाकी स्कोर किए जाते हैं। एक और रिपोर्ट करने पर यह जाँच केवल अभ्यास बन जाएगी।',
  fallbackWarning:
    'इस क्विज़ में ऑफ़लाइन स्रोत-पाठ से बने प्रश्न शामिल हैं, बिना किसी ऑनलाइन प्रदाता को अध्ययन पाठ भेजे। यह पाठ स्मरण की जाँच करता है, अवधारणा की पूर्ण दक्षता की नहीं।',
  changedRemainingNote: 'मूल प्रश्न सेट बदल गया है। शेष प्रश्न केवल अभ्यास के लिए हैं।',
  shortRangeNote:
    '10 से कम स्रोत-सत्यापित प्रश्न उपलब्ध हैं। आप अभ्यास कर सकते हैं, पर इससे XP, कवरेज या रिव्यू कार्ड नहीं मिलेंगे।',
  questionAria: 'प्रश्न',
  interleavedLabel: 'पिछले अध्ययन से पुनरावृत्ति प्रश्न',
  optionsAria: 'विकल्प',
  howSureAria: 'आप कितने आश्वस्त हैं?',
  howSureLabel: 'आप कितने आश्वस्त हैं?',
  confGreen: 'हरा',
  confGreenHint: 'पक्का',
  confAmber: 'पीला',
  confAmberHint: '50-50',
  confRed: 'लाल',
  confRedHint: 'अनुमान',
  verdictCorrect: '✓ सही',
  verdictIncorrect: '✕ गलत। सही उत्तर: {answer}',
  sourceFooter: 'स्रोत: पृष्ठ {page}, अनुच्छेद {paragraph}',
  sourceUnavailable: 'स्रोत पृष्ठ उपलब्ध नहीं।',
  seeResult: 'परिणाम देखें',
  nextQuestion: 'अगला प्रश्न',
  reportBadQuestion: 'ख़राब प्रश्न की रिपोर्ट करें',
  emergencySkip: 'आपातकालीन स्किप',
  reportAfterWrongNote:
    'अब रिपोर्ट करने पर यह प्रश्न हट जाता है, पर पास तय करते समय इसका सहेजा गया उत्तर गिना जाएगा।',
  seeScoredResult: 'स्कोर किया गया परिणाम देखें',
  scoring: 'स्कोरिंग हो रही है…',
  resultAria: 'जाँच परिणाम',
  savedPracticeHeading: 'सहेजा गया अभ्यास',
  practiceOnlyHeading: 'केवल अभ्यास',
  historicalHeading: 'ऐतिहासिक परिणाम',
  passedHeading: 'उत्तीर्ण',
  notPassedHeading: 'उत्तीर्ण नहीं',
  noNewRewards: 'कोई नया XP, कवरेज या रिव्यू कार्ड नहीं।',
  xpAwarded: 'स्रोत-पाठ स्मरण के लिए +{xp} XP।',
  coverageAddedFor: 'कवरेज जोड़ा गया:',
  coverageUnchanged: 'कवरेज नहीं बढ़ा।',
  revisitPages: 'इन स्रोत पृष्ठों को फिर से पढ़ें, फिर प्रयास करें:',
  openInReader: 'रीडर में खोलें',
  openSourceBook: 'स्रोत पुस्तक खोलें'
}

export const GATE_MESSAGES: ScreenCatalogue<GateMessageKey> = { en, hi }

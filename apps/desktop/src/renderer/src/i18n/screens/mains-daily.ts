import type { ScreenCatalogue } from './types'

const en = {
  dailyOwner: 'Added by you',
  dailyOfficial: 'Official paper',
  dailyGenerated: 'Generated, not from UPSC',
  dailyLoadError: "Today's question could not load.",
  dailyStartError: "Today's question could not start.",
  dailyAnotherError: 'Another question could not be found.',
  dailyHeading: "Today's answer",
  dailyLoading: "Loading today's question…",
  dailyWriting: 'You have an answer in progress. Finish it below.',
  dailyNothing:
    'There is no question to suggest yet. Add one to the bank, import some from an official paper, or finish a study session so a question can be made from its topic.',
  dailyAnother: 'Suggest another',
  dailyRetry: 'Load it again',
  dailyDoneOne:
    'Done for today: {count} answer written. The next question comes tomorrow; the bank below is open for more.',
  dailyDoneMore:
    'Done for today: {count} answers written. The next question comes tomorrow; the bank below is open for more.',
  dailyStart: 'Start: {marks} marks, {minutes} minutes, {words} words',
  dailyStreakOne: '{days} day in a row',
  dailyStreakMore: '{days} days in a row',
  dailyTotalOne: '· best {best} · {days} day in total',
  dailyTotalMore: '· best {best} · {days} days in total',
  dailyWeek: 'Answers in the last seven days',
  dailyWeekAnswerOne: '{name}: {answers} answer',
  dailyWeekAnswerMore: '{name}: {answers} answers',
  directiveHeading: 'Directive coach',
  directiveIntro:
    'Original offline writing prompts for this question only, not official guidance or a score. Check the full question and all its demands yourself.',
  directiveUnclear: 'There is no clear single leading directive. Choose a guide manually.',
  directiveChoose: 'Choose a directive guide',
  directiveSelect: 'Select guide',
  directiveSuggested: 'Suggested starting point: {directive}',
  directiveCandidates: 'Directive-like words found: {words}.',
  directiveCheck: 'Check yourself: {check}',
  outlineLoadError: 'Your local outline could not load. Retry to reopen it.',
  outlineSaveError:
    'Outline could not be saved. Your text stays here. Reload if it was changed elsewhere.',
  outlineStartError:
    'Timed practice could not start. Reload the saved outline or resume an active draft.',
  outlineRemoveError: 'Outline could not be removed. Reload and try again.',
  outlineSaved: 'Private outline saved.',
  outlineRemoved: 'Private outline removed.',
  outlineHeading: 'Specialty outline workshop',
  outlineIntro:
    'Organize an argument before writing. No marks or XP; these are your own notes, not an examiner’s grade.',
  outlineSpecialty: 'Practice specialty',
  outlineLoading: 'Loading local outline…',
  outlineReload: 'Reload saved outline',
  outlinePrompt: 'Practice question',
  outlineConsent: 'I authored this material or have permission for private use.',
  outlineSave: 'Save private outline',
  outlineDiscard: 'Discard unsaved edits',
  outlineRemove: 'Remove saved outline',
  outlineRemoveQuestion: 'Remove this outline and its notes? Your practice answers stay.',
  outlineConfirmRemove: 'Confirm removal',
  outlineKeep: 'Keep outline',
  outlineTimedNote:
    'The saved question starts a separate, blank answer. Your outline and notes stay here.',
  outlineTimedFormat: 'Timed practice format',
  outlineChooseFormat: 'Choose a format',
  outlineTen: '10 marks · 7 minutes',
  outlineFifteen: '15 marks · 11 minutes',
  outlineStart: 'Start timed practice',
  outlineEssayNote:
    ' This is a short writing drill, not the UPSC Essay examination format or full paper.'
} as const

export type MainsDailyMessageKey = keyof typeof en

const hi: Record<MainsDailyMessageKey, string> = {
  dailyOwner: 'आपके जोड़े गए',
  dailyOfficial: 'आधिकारिक पेपर',
  dailyGenerated: 'तैयार किया गया, UPSC से नहीं',
  dailyLoadError: 'आज का प्रश्न लोड नहीं हो पाया।',
  dailyStartError: 'आज का प्रश्न शुरू नहीं हो पाया।',
  dailyAnotherError: 'दूसरा प्रश्न नहीं मिला।',
  dailyHeading: 'आज का उत्तर',
  dailyLoading: 'आज का प्रश्न लोड हो रहा है…',
  dailyWriting: 'आपका एक उत्तर अभी चल रहा है। नीचे उसे पूरा करें।',
  dailyNothing:
    'अभी सुझाने के लिए कोई प्रश्न नहीं है। बैंक में प्रश्न जोड़ें, आधिकारिक पेपर से आयात करें, या अध्ययन सत्र पूरा करें ताकि उसके विषय से प्रश्न बनाया जा सके।',
  dailyAnother: 'दूसरा प्रश्न सुझाएँ',
  dailyRetry: 'फिर लोड करें',
  dailyDoneOne:
    'आज का अभ्यास पूरा: {count} उत्तर लिखा गया। अगला प्रश्न कल आएगा; नीचे बैंक से और अभ्यास कर सकते हैं।',
  dailyDoneMore:
    'आज का अभ्यास पूरा: {count} उत्तर लिखे गए। अगला प्रश्न कल आएगा; नीचे बैंक से और अभ्यास कर सकते हैं।',
  dailyStart: 'शुरू करें: {marks} अंक, {minutes} मिनट, {words} शब्द',
  dailyStreakOne: 'लगातार {days} दिन',
  dailyStreakMore: 'लगातार {days} दिन',
  dailyTotalOne: '· सबसे लंबी श्रृंखला {best} · कुल {days} दिन',
  dailyTotalMore: '· सबसे लंबी श्रृंखला {best} · कुल {days} दिन',
  dailyWeek: 'पिछले सात दिनों के उत्तर',
  dailyWeekAnswerOne: '{name}: {answers} उत्तर',
  dailyWeekAnswerMore: '{name}: {answers} उत्तर',
  directiveHeading: 'निर्देश शब्द मार्गदर्शक',
  directiveIntro:
    'केवल इस प्रश्न के लिए मौलिक ऑफ़लाइन लेखन संकेत, आधिकारिक मार्गदर्शन या स्कोर नहीं। पूरा प्रश्न और उसकी सभी माँगें स्वयं जाँचें।',
  directiveUnclear: 'कोई एक स्पष्ट प्रमुख निर्देश शब्द नहीं मिला। मार्गदर्शिका स्वयं चुनें।',
  directiveChoose: 'निर्देश शब्द की मार्गदर्शिका चुनें',
  directiveSelect: 'मार्गदर्शिका चुनें',
  directiveSuggested: 'सुझाया गया शुरुआती निर्देश: {directive}',
  directiveCandidates: 'निर्देश जैसे शब्द मिले: {words}।',
  directiveCheck: 'स्वयं जाँचें: {check}',
  outlineLoadError: 'आपकी स्थानीय रूपरेखा लोड नहीं हुई। फिर खोलने के लिए दोबारा प्रयास करें।',
  outlineSaveError: 'रूपरेखा सहेजी नहीं गई। आपका पाठ यहीं है। कहीं और बदली है तो फिर लोड करें।',
  outlineStartError:
    'समयबद्ध अभ्यास शुरू नहीं हुआ। सहेजी रूपरेखा फिर खोलें या सक्रिय ड्राफ्ट जारी रखें।',
  outlineRemoveError: 'रूपरेखा हटाई नहीं गई। फिर लोड कर प्रयास करें।',
  outlineSaved: 'निजी रूपरेखा सहेजी गई।',
  outlineRemoved: 'निजी रूपरेखा हटाई गई।',
  outlineHeading: 'विशेष विषय रूपरेखा अभ्यास',
  outlineIntro:
    'लिखने से पहले तर्क व्यवस्थित करें। कोई अंक या XP नहीं; ये आपके अपने नोट्स हैं, परीक्षक का ग्रेड नहीं।',
  outlineSpecialty: 'अभ्यास का विषय',
  outlineLoading: 'स्थानीय रूपरेखा लोड हो रही है…',
  outlineReload: 'सहेजी रूपरेखा फिर लोड करें',
  outlinePrompt: 'अभ्यास प्रश्न',
  outlineConsent: 'यह सामग्री मैंने लिखी है या मुझे निजी उपयोग की अनुमति है।',
  outlineSave: 'निजी रूपरेखा सहेजें',
  outlineDiscard: 'बिना सहेजे बदलाव हटाएँ',
  outlineRemove: 'सहेजी रूपरेखा हटाएँ',
  outlineRemoveQuestion: 'यह रूपरेखा और इसके नोट्स हटाएँ? आपके अभ्यास उत्तर बने रहेंगे।',
  outlineConfirmRemove: 'हटाने की पुष्टि करें',
  outlineKeep: 'रूपरेखा रखें',
  outlineTimedNote:
    'सहेजे प्रश्न से अलग, खाली उत्तर शुरू होता है। आपकी रूपरेखा और नोट्स यहीं रहते हैं।',
  outlineTimedFormat: 'समयबद्ध अभ्यास प्रारूप',
  outlineChooseFormat: 'प्रारूप चुनें',
  outlineTen: '10 अंक · 7 मिनट',
  outlineFifteen: '15 अंक · 11 मिनट',
  outlineStart: 'समयबद्ध अभ्यास शुरू करें',
  outlineEssayNote: ' यह छोटा लेखन अभ्यास है, UPSC Essay परीक्षा का प्रारूप या पूरा पेपर नहीं।'
}

export const MAINS_DAILY_MESSAGES: ScreenCatalogue<MainsDailyMessageKey> = { en, hi }

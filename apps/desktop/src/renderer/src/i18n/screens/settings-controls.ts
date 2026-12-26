import type { ScreenCatalogue } from './types'

const en = {
  localUnavailable: 'Local service unavailable. Check the engine status and retry.',
  localFailure: 'Something went wrong: {detail}',
  timerLimit: 'Focus must be 5–180 minutes and break 1–60 minutes.',
  timer: 'Focus timer',
  focusMinutes: 'Focus minutes',
  breakMinutes: 'Break minutes',
  saveTimer: 'Save timer',
  examInvalidDate: 'Enter a valid exam date.',
  examInvalidTarget: 'The exam target must be 1 to 60 characters.',
  examTarget: 'Exam target',
  examPurpose:
    'Used to show your study timeline. It is not needed to build source-text recall checks.',
  examSave: 'Save exam target',
  examDate: 'Exam date',
  examDateSave: 'Save exam date',
  examAssumed: 'No date set yet: forecasts use an assumed date in 2028.',
  save: 'Save',
  goalLimit: 'Daily goal must be 10–600 minutes and the bad-day goal 5–300 minutes.',
  goals: 'Daily goals',
  goalsPurpose:
    'A day counts for your streak when this many minutes passed the recall gate. On a bad day the smaller goal applies.',
  goalDailyLabel: 'Daily goal (verified min)',
  goalDailyAria: 'Daily goal minutes',
  goalBadLabel: 'Bad-day goal (verified min)',
  goalBadAria: 'Bad-day goal minutes',
  goalSave: 'Save goals',
  sleepGuard: 'Sleep guard',
  sleepPurpose:
    'During this window Today shows a gentle note that sleep helps memory. Nothing is ever locked.',
  sleepRemind: 'Remind me to sleep',
  sleepStarts: 'Sleep starts',
  sleepEnds: 'Sleep ends',
  sleepSave: 'Save sleep guard',
  petHello: 'Your pet said hello.',
  petNoHello: 'The pet did not answer. Is OpenPets running?',
  pet: 'Pet',
  petChecking: 'Checking the pet…',
  petConnected: 'Your pet is connected.',
  petNotRunning:
    'OpenPets is not running. Start it and the pet will join in; JARVIS works fine without it.',
  petMode: 'Pet mode',
  petCoach: 'Coach: warm and encouraging',
  petStrict: 'Strict: short and factual',
  petSilent: 'Silent: animations only',
  petSave: 'Save pet mode',
  petSayHello: 'Say hello',
  guardInvalidRule: 'Could not read "{detail}". Use one app per line, like: Steam = distraction',
  guardMaxRules: 'At most 50 app rules.',
  guard: 'Focus Guard',
  guardPurpose:
    'Optional. While a focus block is running, JARVIS notices whether the foreground app is study, neutral or a distraction, and gives one gentle nudge after about two minutes of distraction.',
  guardOnlyFocus: 'It watches only while a focus block is running.',
  guardStorage:
    'It stores only the category and the app name, never window titles or web addresses.',
  guardLocal: 'Everything stays on this PC. You can delete it under Privacy.',
  guardOn: 'Turn on Focus Guard',
  doomscroll: 'Doomscroll detector',
  doomscrollConsent:
    'Turn on the doomscroll detector (separate opt-in). It also watches during the planned study window from your daily plan, even before a focus block starts, so planned-versus- actual distraction shows in Insights. Same storage: category and app name only, on this PC only.',
  guardRulesLabel: 'Your app rules (one per line, they win over the built-in rules)',
  guardRulesAria: 'Custom app rules',
  guardSave: 'Save Focus Guard'
} as const

export type SettingsControlsMessageKey = keyof typeof en

const hi: Record<SettingsControlsMessageKey, string> = {
  localUnavailable: 'स्थानीय सेवा उपलब्ध नहीं है। इंजन की स्थिति जाँचकर फिर कोशिश करें।',
  localFailure: 'कुछ गड़बड़ हुई: {detail}',
  timerLimit: 'फ़ोकस 5–180 मिनट और ब्रेक 1–60 मिनट का होना चाहिए।',
  timer: 'फ़ोकस टाइमर',
  focusMinutes: 'फ़ोकस मिनट',
  breakMinutes: 'ब्रेक के मिनट',
  saveTimer: 'टाइमर सहेजें',
  examInvalidDate: 'सही परीक्षा तारीख दर्ज करें।',
  examInvalidTarget: 'परीक्षा का लक्ष्य 1 से 60 अक्षरों का होना चाहिए।',
  examTarget: 'परीक्षा का लक्ष्य',
  examPurpose:
    'आपके अध्ययन की समयरेखा दिखाने के लिए है। स्रोत टेक्स्ट से याद करने की जाँच बनाने के लिए इसकी ज़रूरत नहीं है।',
  examSave: 'परीक्षा का लक्ष्य सहेजें',
  examDate: 'परीक्षा की तारीख',
  examDateSave: 'परीक्षा की तारीख सहेजें',
  examAssumed: 'अभी कोई तारीख तय नहीं है: अनुमान के लिए 2028 की एक मानी हुई तारीख ली जाती है।',
  save: 'सहेजें',
  goalLimit: 'दैनिक लक्ष्य 10–600 मिनट और कम पढ़ाई वाले दिन का लक्ष्य 5–300 मिनट होना चाहिए।',
  goals: 'दैनिक लक्ष्य',
  goalsPurpose:
    'इतने मिनट की पढ़ाई याद करने की जाँच पास कर ले, तब आपका दिन स्ट्रीक में गिना जाता है। कम पढ़ाई वाले दिन छोटा लक्ष्य लागू होता है।',
  goalDailyLabel: 'दैनिक लक्ष्य (जाँचे गए मिनट)',
  goalDailyAria: 'दैनिक लक्ष्य के मिनट',
  goalBadLabel: 'कम पढ़ाई वाले दिन का लक्ष्य (जाँचे गए मिनट)',
  goalBadAria: 'कम पढ़ाई वाले दिन के लक्ष्य के मिनट',
  goalSave: 'लक्ष्य सहेजें',
  sleepGuard: 'नींद का रिमाइंडर',
  sleepPurpose:
    'इस समय Today स्क्रीन पर नींद से याददाश्त बेहतर होने का हल्का रिमाइंडर दिखता है। कुछ भी लॉक नहीं होता।',
  sleepRemind: 'सोने की याद दिलाएँ',
  sleepStarts: 'सोने का समय',
  sleepEnds: 'जागने का समय',
  sleepSave: 'नींद का रिमाइंडर सहेजें',
  petHello: 'आपके पेट ने हैलो कहा।',
  petNoHello: 'पेट ने जवाब नहीं दिया। क्या OpenPets चल रहा है?',
  pet: 'पेट',
  petChecking: 'पेट की स्थिति जाँच रहे हैं…',
  petConnected: 'आपका पेट जुड़ा हुआ है।',
  petNotRunning:
    'OpenPets नहीं चल रहा। इसे चालू करने पर पेट जुड़ जाएगा। JARVIS इसके बिना भी काम करता है।',
  petMode: 'पेट का मोड',
  petCoach: 'कोच: भरोसा दिलाने और प्रोत्साहन देने वाला',
  petStrict: 'सख्त: संक्षिप्त और तथ्यों पर आधारित',
  petSilent: 'शांत: केवल ऐनिमेशन',
  petSave: 'पेट का मोड सहेजें',
  petSayHello: 'हैलो कहें',
  guardInvalidRule:
    '"{detail}" नहीं समझा जा सका। हर लाइन पर एक ऐप लिखें, जैसे: Steam = distraction',
  guardMaxRules: 'अधिकतम 50 ऐप नियम।',
  guard: 'फ़ोकस गार्ड',
  guardPurpose:
    'वैकल्पिक। फ़ोकस ब्लॉक के दौरान JARVIS देखता है कि सामने खुला ऐप study (पढ़ाई), neutral (तटस्थ) या distraction (ध्यान भटकाने वाला) है। लगभग दो मिनट तक ध्यान भटकने पर एक हल्का रिमाइंडर देता है।',
  guardOnlyFocus: 'यह केवल फ़ोकस ब्लॉक चलते समय देखता है।',
  guardStorage: 'यह केवल श्रेणी और ऐप का नाम सहेजता है, विंडो का शीर्षक या वेब पता कभी नहीं।',
  guardLocal: 'सब कुछ इसी PC पर रहता है। Privacy में जाकर इसे हटा सकते हैं।',
  guardOn: 'फ़ोकस गार्ड चालू करें',
  doomscroll: 'डूमस्क्रॉल डिटेक्टर',
  doomscrollConsent:
    'डूमस्क्रॉल डिटेक्टर चालू करें (अलग से अनुमति)। यह रोज़ की योजना में तय अध्ययन समय में भी देखता है, फ़ोकस ब्लॉक शुरू होने से पहले भी। इससे Insights में तय योजना और असली ध्यान भटकने का अंतर दिखता है। वही डेटा सहेजता है: केवल श्रेणी और ऐप का नाम, केवल इसी PC पर।',
  guardRulesLabel: 'आपके ऐप के नियम (हर लाइन पर एक, आपके नियम पहले से बने नियमों से ऊपर हैं)',
  guardRulesAria: 'अपने ऐप के नियम',
  guardSave: 'फ़ोकस गार्ड सहेजें'
}

export const SETTINGS_CONTROLS_MESSAGES: ScreenCatalogue<SettingsControlsMessageKey> = { en, hi }

import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  mainsRegion: 'Current affairs Mains practice',
  build: 'Build linked Mains practice prompt',
  mainsHelp:
    'Choose a currently reconfirmed headline microtheme and a distinct saved local CA passage. Review both exact PDF excerpts. Headline metadata is context, not verified fact; this is an offline template, not an official question or automatic grading.',
  staticNode: 'Static microtheme',
  savedLink: 'Choose saved link',
  caPassage: 'Current affairs passage',
  savedPassage: 'Choose saved PDF passage',
  page: 'Page {page}',
  directive: 'Practice directive',
  Discuss: 'Discuss',
  Analyse: 'Analyse',
  marks: 'Practice marks',
  preview: 'Preview linked practice question',
  context: 'Headline context (not verified fact): {title}',
  timing: '{marks} marks · {words} words · {minutes} minutes',
  staticCitation: 'Exact static microtheme passage',
  caCitation: 'Exact current-affairs passage',
  passageMeta: 'PDF {document} · Page {page} · Passage {chunk} · Characters {start}–{end}',
  editionHash: 'Edition SHA-256: {hash}',
  privateConsent: 'I reviewed the exact prompt and both local passages and may use them privately.',
  privateSave: 'Save private Mains practice question',
  saveOk: 'Saved a private manual practice question in your Mains question bank.',
  stale:
    'Source or link not current. Reconfirm the headline edition and both local passages, then preview again.',
  mainsError: 'Could not verify this request. No success claimed; refresh before retrying.',
  close: 'Close linked practice prompt',
  quiz: 'Daily quiz',
  quizHelp:
    'Ten questions from the exact words of saved news when enough is saved: blanks and headline matches from this day first, topped up from the previous week and then the previous 30 days. It checks what the publisher wrote, not whether it is true. No XP or study credit.',
  quizLoadError: 'Could not load the quiz of this day.',
  quizError: 'The quiz did not work. Try again.',
  score: 'Practice score: {correct} of {total}',
  yourChoice: '(your choice)',
  inSource: '(in the source)',
  headlineMatch: 'Headline match',
  blank: 'Fill in the blank',
  today: 'From this day',
  prior_week: 'Top-up from the previous week',
  prior_30d: 'Top-up from the previous 30 days',
  aiDisclosure:
    'AI chose this blank and the wrong options; AI-generated choices are not verified. The answer is from the source.',
  correct: 'Correct.',
  skipped: 'Skipped.',
  wrong: 'Wrong.',
  source: 'Source: {title}',
  submit: 'Submit {answered} of {total}',
  making: 'Making the quiz…',
  newQuiz: 'New quiz for this day',
  startQuiz: 'Start quiz',
  newAi: 'New quiz with AI help',
  startAi: 'Start with AI help'
}
const hi: typeof en = {
  mainsRegion: 'समसामयिकी Mains अभ्यास',
  build: 'लिंक किए Mains अभ्यास प्रश्न बनाएँ',
  mainsHelp:
    'वर्तमान में फिर पुष्ट सुर्खी का सूक्ष्म-विषय और एक अलग सहेजा गया स्थानीय समसामयिकी अंश चुनें। दोनों सटीक PDF अंशों की समीक्षा करें। सुर्खी की जानकारी संदर्भ है, सत्यापित तथ्य नहीं; यह एक ऑफ़लाइन टेम्पलेट है, आधिकारिक प्रश्न या अपने-आप ग्रेडिंग नहीं।',
  staticNode: 'स्थिर सूक्ष्म-विषय',
  savedLink: 'सहेजा गया लिंक चुनें',
  caPassage: 'समसामयिकी अंश',
  savedPassage: 'सहेजा गया PDF अंश चुनें',
  page: 'पृष्ठ {page}',
  directive: 'अभ्यास निर्देश',
  Discuss: 'Discuss (चर्चा करें)',
  Analyse: 'Analyse (विश्लेषण करें)',
  marks: 'अभ्यास अंक',
  preview: 'लिंक किए अभ्यास प्रश्न का पूर्वावलोकन करें',
  context: 'सुर्खी का संदर्भ (सत्यापित तथ्य नहीं): {title}',
  timing: '{marks} अंक · {words} शब्द · {minutes} मिनट',
  staticCitation: 'स्थिर सूक्ष्म-विषय का सटीक अंश',
  caCitation: 'समसामयिकी का सटीक अंश',
  passageMeta: 'PDF {document} · पृष्ठ {page} · अंश {chunk} · अक्षर {start}–{end}',
  editionHash: 'संस्करण SHA-256: {hash}',
  privateConsent:
    'मैंने सटीक प्रश्न और दोनों स्थानीय अंशों की समीक्षा की है और इन्हें निजी उपयोग में ले सकता हूँ।',
  privateSave: 'निजी Mains अभ्यास प्रश्न सहेजें',
  saveOk: 'आपके Mains प्रश्न बैंक में निजी मैनुअल अभ्यास प्रश्न सहेजा गया।',
  stale:
    'स्रोत या लिंक वर्तमान नहीं है। सुर्खी के संस्करण और दोनों स्थानीय अंशों की फिर पुष्टि करें, फिर पूर्वावलोकन करें।',
  mainsError:
    'इस अनुरोध का सत्यापन नहीं हो सका। सफलता का दावा नहीं है; फिर प्रयास करने से पहले रीफ़्रेश करें।',
  close: 'लिंक किया अभ्यास प्रश्न बंद करें',
  quiz: 'दैनिक क्विज़',
  quizHelp:
    'पर्याप्त समाचार सहेजे होने पर दस प्रश्न उन्हीं के सटीक शब्दों से: पहले इसी दिन के रिक्त स्थान और सुर्खी मिलान, फिर पिछले सप्ताह और पिछले 30 दिनों से अतिरिक्त प्रश्न। इससे जाँच होती है कि प्रकाशक ने क्या लिखा, यह नहीं कि वह सच है। कोई XP या अध्ययन क्रेडिट नहीं।',
  quizLoadError: 'इस दिन का क्विज़ लोड नहीं हो सका।',
  quizError: 'क्विज़ पूरा नहीं हो सका। फिर प्रयास करें।',
  score: 'अभ्यास स्कोर: {correct} / {total}',
  yourChoice: '(आपका विकल्प)',
  inSource: '(स्रोत में)',
  headlineMatch: 'सुर्खी मिलान',
  blank: 'रिक्त स्थान भरें',
  today: 'इसी दिन से',
  prior_week: 'पिछले सप्ताह से अतिरिक्त प्रश्न',
  prior_30d: 'पिछले 30 दिनों से अतिरिक्त प्रश्न',
  aiDisclosure:
    'AI ने यह रिक्त स्थान और गलत विकल्प चुने हैं; AI द्वारा बनाए गए विकल्प सत्यापित नहीं हैं। उत्तर स्रोत से है।',
  correct: 'सही।',
  skipped: 'छोड़ा गया।',
  wrong: 'गलत।',
  source: 'स्रोत: {title}',
  submit: '{answered} / {total} जमा करें',
  making: 'क्विज़ बनाया जा रहा है…',
  newQuiz: 'इस दिन का नया क्विज़',
  startQuiz: 'क्विज़ शुरू करें',
  newAi: 'AI की मदद से नया क्विज़',
  startAi: 'AI की मदद से शुरू करें'
}
export const CA_PRACTICE_PROMPTS_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
export type CaPracticePromptKey = keyof typeof en
export function useCaPracticeText(): (
  key: CaPracticePromptKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_PRACTICE_PROMPTS_MESSAGES, locale, key, vars)
}

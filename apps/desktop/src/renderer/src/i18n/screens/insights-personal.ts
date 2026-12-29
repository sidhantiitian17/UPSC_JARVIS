import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'
const en = {
  fieldPrompt: 'Question',
  fieldTopic: 'Candidate syllabus topic',
  fieldQuote: 'Source quote',
  fieldAnswer: 'Answer to check',
  headSyllabus: 'syllabus node',
  headGrounded: 'grounded',
  headDirective: 'directive',
  headTrap: 'trap flag',
  headRelevance: 'upsc relevance',
  decisionHeading: 'Study decisions',
  decisionRules:
    'Local English word matches only. Topic overlap scores 0–4. A literal quote match cannot verify an answer. Nothing is saved, graded or tagged.',
  decisionAiOff:
    'AI decisions are off until a model beats these rules on independently reviewed test examples it was not trained on. This check stays on this device.',
  decisionError: 'Could not check decisions. Try again.',
  scheduleHeading: 'Personal review schedule',
  scheduleHint:
    'Fit FSRS decay locally on the first 70% of at least 1,000 distinct cards with delayed, measured answers. Apply only if prediction error drops on the later 30%. Changes affect future reviews, not existing due dates.',
  scheduleError: 'Cannot confirm schedule. Reopen Insights to refresh.',
  decisionChecking: 'Checking…',
  decisionCheck: 'Check decisions',
  scheduleDefaults: 'Restore defaults',
  scheduleApply: 'Fit and apply if better',
  scheduleValues: '{reason} · decay {decay}',
  scheduleBrier: ' · Held-out Brier (lower is better): default {default}, candidate {candidate}'
} as const
export type PersonalKey = keyof typeof en
const hi: Record<PersonalKey, string> = {
  fieldPrompt: 'प्रश्न',
  fieldTopic: 'संभावित पाठ्यक्रम टॉपिक',
  fieldQuote: 'स्रोत उद्धरण',
  fieldAnswer: 'जाँचने के लिए उत्तर',
  headSyllabus: 'पाठ्यक्रम मद',
  headGrounded: 'स्रोत-आधारित',
  headDirective: 'निर्देश',
  headTrap: 'भ्रामक शब्द का संकेत',
  headRelevance: 'UPSC प्रासंगिकता',
  decisionHeading: 'अध्ययन निर्णय',
  decisionRules:
    'केवल स्थानीय अंग्रेज़ी शब्द मिलान। टॉपिक समानता का स्कोर 0–4 है। उद्धरण का शाब्दिक मिलान उत्तर सत्यापित नहीं कर सकता। कुछ सहेजा, अंकित या टैग नहीं किया जाता।',
  decisionAiOff:
    'AI निर्णय बंद हैं जब तक कोई मॉडल उन स्वतंत्र रूप से समीक्षित परीक्षण उदाहरणों पर इन नियमों से बेहतर साबित न हो जिन पर उसे प्रशिक्षित नहीं किया गया। यह जाँच इसी डिवाइस पर रहती है।',
  decisionError: 'निर्णय नहीं जाँचे जा सके। फिर प्रयास करें।',
  scheduleHeading: 'व्यक्तिगत पुनरावृत्ति शेड्यूल',
  scheduleHint:
    'विलंबित, मापे गए उत्तर वाले कम से कम 1,000 अलग कार्डों के पहले 70% पर स्थानीय रूप से FSRS भूलने की दर फ़िट करें। केवल बाद के 30% पर अनुमान की त्रुटि घटने पर लागू करें। बदलाव भविष्य की पुनरावृत्ति पर लागू हैं, मौजूदा देय तारीखों पर नहीं।',
  scheduleError: 'शेड्यूल की पुष्टि नहीं हो सकी। रीफ़्रेश करने के लिए प्रगति विश्लेषण फिर खोलें।',
  decisionChecking: 'जाँच हो रही है…',
  decisionCheck: 'निर्णय जाँचें',
  scheduleDefaults: 'डिफ़ॉल्ट बहाल करें',
  scheduleApply: 'बेहतर हो तो फ़िट और लागू करें',
  scheduleValues: '{reason} · भूलने की दर {decay}',
  scheduleBrier: ' · अलग परीक्षण का Brier (कम बेहतर): डिफ़ॉल्ट {default}, संभावित {candidate}'
}
export const INSIGHTS_PERSONAL_MESSAGES: ScreenCatalogue<PersonalKey> = { en, hi }
export function usePersonalText(): (
  key: PersonalKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(INSIGHTS_PERSONAL_MESSAGES, locale, key, vars)
}

import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  title: 'Full FSRS review fit (experimental)',
  intro:
    'Consider all 21 local FSRS weights by bounded replay of intact histories. At least 700 earlier and 300 later distinct cards with diverse outcomes and rating histories are required.',
  caution:
    'Retrospective, not a prospective accuracy guarantee. The optional official optimizer is not bundled. Existing card due dates do not change.',
  preview: 'Preview full fit',
  apply: 'Confirm and apply to future reviews',
  rollback: 'Restore previous schedule',
  counts: '{train} earlier / {test} held-out cards',
  summary: 'Held-out log loss: default {default}, current {current}, candidate {candidate}',
  brier: 'Held-out Brier: default {default}, current {current}, candidate {candidate}',
  weights: 'Candidate parameters (21)',
  active: 'Full fit active for future reviews.',
  busy: 'Working locally. This may take a moment.',
  failed:
    'Could not confirm the full fit. Preview again; the new schedule changes only after a confirmed apply.',
  noFit: 'No eligible candidate to apply.',
  ready:
    'The candidate improved both held-out scores. Confirm only if you want to use it for future reviews.'
} as const
type Key = keyof typeof en
const hi: Record<Key, string> = {
  title: 'पूरा FSRS रिव्यू फिट (प्रयोगात्मक)',
  intro:
    'पूरे पुराने रिकॉर्ड के सीमित स्थानीय परीक्षण से FSRS के 21 वज़न पर विचार करें। कम से कम 700 पहले और 300 बाद के अलग कार्ड, अलग-अलग रेटिंग और सही-गलत जवाब चाहिए।',
  caution:
    'यह पुराने रिकॉर्ड की जाँच है, भविष्य की सटीकता की गारंटी नहीं। आधिकारिक वैकल्पिक ऑप्टिमाइज़र शामिल नहीं है। मौजूदा कार्ड की रिव्यू तारीख नहीं बदलती।',
  preview: 'पूरा फिट पहले देखें',
  apply: 'पुष्टि करके भविष्य के रिव्यू पर लागू करें',
  rollback: 'पिछला शेड्यूल बहाल करें',
  counts: '{train} पहले / {test} बाद के जाँच कार्ड',
  summary: 'बाद के कार्ड का लॉग लॉस: डिफ़ॉल्ट {default}, मौजूदा {current}, नया {candidate}',
  brier: 'बाद के कार्ड का Brier स्कोर: डिफ़ॉल्ट {default}, मौजूदा {current}, नया {candidate}',
  weights: 'प्रस्तावित वज़न (21)',
  active: 'भविष्य के रिव्यू के लिए पूरा फिट चालू है।',
  busy: 'स्थानीय काम जारी है। कुछ समय लग सकता है।',
  failed:
    'पूरे फिट की पुष्टि नहीं हो सकी। फिर से प्रीव्यू देखें। पुष्टि वाला बदलाव पूरा हुआ हो तभी नया शेड्यूल लागू होगा।',
  noFit: 'लागू करने के लिए योग्य प्रस्ताव नहीं मिला।',
  ready:
    'नए प्रस्ताव ने बाद के कार्ड पर दोनों स्कोर सुधारे। भविष्य के रिव्यू में इस्तेमाल करना हो तभी पुष्टि करें।'
}
export const FSRS_FULL_MESSAGES: ScreenCatalogue<Key> = { en, hi }
export function useFsrsFullText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(FSRS_FULL_MESSAGES, locale, key, vars)
}

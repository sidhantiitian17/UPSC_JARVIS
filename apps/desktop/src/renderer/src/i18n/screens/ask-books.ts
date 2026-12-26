import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  title: 'Ask your books',
  closer: 'Hide',
  back: 'Back to your answer',
  privacy: 'Book questions are hidden while the privacy state is unresolved.',
  recall: 'Questions to your books open again after the recall gate.',
  question: 'Your question',
  followUp: 'Ask a follow-up',
  ask: 'Ask',
  newQuestion: 'New question',
  intro:
    'Searches the text of every book in your library. If you turned on study AI in Settings, the question and the passages found are sent to that AI to word an answer.',
  busy: 'Looking in your books. With AI on this can take a minute.',
  typeQuestion: 'Type a question first.',
  failed: 'That did not work. Check that the local service is running, then try again.',
  earlier: 'Earlier questions ({n})',
  delete: 'Delete',
  deleteTitle: 'Delete “{title}”',
  deleteConfirm: 'Delete every question and answer?',
  deleteAll: 'Delete all',
  yesDeleteAll: 'Yes, delete all',
  keep: 'Keep',
  answered: 'Where this comes from',
  passages: 'Best passages in your books',
  not_in_books: 'Closest passages, which may not answer this',
  notFound: 'This is not in your books.',
  place: '{title}, page {page}, paragraph {paragraph}',
  openPlace: 'Open {place}',
  shortPage: 'p. {page}',
  sourceUnavailable:
    'Exact PDF source is unavailable for this passage. Ask again for a current native-text source.',
  aiCaveat:
    'Written by AI ({model}). The app checked that the quoted words are in your book, not that the meaning is right. Read the passage before you rely on it.',
  droppedOne: '1 sentence was left out because your books did not back it.',
  droppedMany: '{n} sentences were left out because your books did not back them.',
  gone: 'Some text this used has changed or was removed from your library, so it is not shown.',
  related: 'Related',
  relatedTitle: 'Related, not used for the answer',
  notChecked: 'not checked'
} as const

type Key = keyof typeof en

const hi: Record<Key, string> = {
  title: 'अपनी किताबों से पूछें',
  closer: 'छिपाएँ',
  back: 'अपने उत्तर पर वापस जाएँ',
  privacy: 'गोपनीयता की स्थिति स्पष्ट होने तक किताबों से जुड़े सवाल छिपे हैं।',
  recall: 'याद्दाश्त की जाँच पूरी होने के बाद आप अपनी किताबों से फिर सवाल पूछ सकते हैं।',
  question: 'आपका सवाल',
  followUp: 'अगला सवाल पूछें',
  ask: 'पूछें',
  newQuestion: 'नया सवाल',
  intro:
    'आपकी लाइब्रेरी की सभी किताबों के टेक्स्ट में खोज होती है। यदि सेटिंग्स में पढ़ाई के लिए AI चालू है, तो उत्तर लिखने के लिए सवाल और मिले अंश उस AI को भेजे जाते हैं।',
  busy: 'आपकी किताबों में खोज रहे हैं। AI चालू हो तो एक मिनट लग सकता है।',
  typeQuestion: 'पहले एक सवाल लिखें।',
  failed: 'यह काम नहीं हुआ। देखें कि स्थानीय सेवा चल रही है, फिर दोबारा कोशिश करें।',
  earlier: 'पिछले सवाल ({n})',
  delete: 'मिटाएँ',
  deleteTitle: '“{title}” मिटाएँ',
  deleteConfirm: 'सभी सवाल और उत्तर मिटाएँ?',
  deleteAll: 'सभी मिटाएँ',
  yesDeleteAll: 'हाँ, सभी मिटाएँ',
  keep: 'रखें',
  answered: 'उत्तर के स्रोत',
  passages: 'आपकी किताबों के सबसे उपयुक्त अंश',
  not_in_books: 'सबसे मिलते-जुलते अंश, जिनमें जवाब होना ज़रूरी नहीं',
  notFound: 'यह आपकी किताबों में नहीं मिला।',
  place: '{title}, पृष्ठ {page}, अनुच्छेद {paragraph}',
  openPlace: '{place} खोलें',
  shortPage: 'पृ. {page}',
  sourceUnavailable:
    'इस अंश का सटीक PDF स्रोत उपलब्ध नहीं है। मूल टेक्स्ट वाले मौजूदा स्रोत के लिए फिर से पूछें।',
  aiCaveat:
    'AI ({model}) ने लिखा है। ऐप ने जाँचा कि उद्धृत शब्द आपकी किताब में हैं, यह नहीं कि उनका अर्थ सही लिया गया है। भरोसा करने से पहले अंश पढ़ें।',
  droppedOne: '1 वाक्य हटा दिया गया क्योंकि आपकी किताबों में उसका समर्थन नहीं मिला।',
  droppedMany: '{n} वाक्य हटा दिए गए क्योंकि आपकी किताबों में उनका समर्थन नहीं मिला।',
  gone: 'इस्तेमाल किया गया कुछ टेक्स्ट बदल गया है या लाइब्रेरी से हटा दिया गया है, इसलिए वह नहीं दिख रहा।',
  related: 'संबंधित',
  relatedTitle: 'संबंधित, उत्तर में इस्तेमाल नहीं किया गया',
  notChecked: 'जाँच नहीं हुई'
}

export const ASK_BOOKS_MESSAGES: ScreenCatalogue<Key> = { en, hi }

export function useAskBooksText(): (key: Key, vars?: Record<string, string | number>) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(ASK_BOOKS_MESSAGES, locale, key, vars)
}

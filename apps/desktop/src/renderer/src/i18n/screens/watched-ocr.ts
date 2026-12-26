import type { ScreenCatalogue } from './types'

const WATCHED_OCR_EN = {
  optIn: 'Automatically read new scanned PDFs from this folder on this computer',
  language: 'Language for new scans',
  english: 'English',
  hindi: 'Hindi',
  both: 'English and Hindi',
  details:
    'Off by default. Uses installed Tesseract only; nothing is uploaded. Telegram files and books already in your library are not started. Pausing import, changing the folder or turning this off pauses automatic reading.',
  unavailable: 'Could not load this folder’s automatic OCR setting.',
  failed: 'Could not save the automatic OCR choice.',
  folderChanged: 'The folder or OCR choice changed. Check the current setting and try again.',
  retry: 'Check OCR setting again'
} as const

export const WATCHED_OCR_MESSAGES = {
  en: WATCHED_OCR_EN,
  hi: {
    optIn: 'इस फ़ोल्डर की नई स्कैन की गई PDF इसी कंप्यूटर पर अपने आप पढ़ें',
    language: 'नई स्कैन की भाषा',
    english: 'अंग्रेज़ी',
    hindi: 'हिंदी',
    both: 'अंग्रेज़ी और हिंदी',
    details:
      'शुरू में बंद रहता है। सिर्फ़ इंस्टॉल किया हुआ Tesseract इस्तेमाल होता है; कुछ भी अपलोड नहीं किया जाता। Telegram की फ़ाइलें और लाइब्रेरी में पहले से मौजूद किताबें अपने आप नहीं पढ़ी जातीं। इम्पोर्ट रोकने, फ़ोल्डर बदलने या इसे बंद करने से अपने आप पढ़ना रुकता है।',
    unavailable: 'इस फ़ोल्डर की अपने आप OCR करने की सेटिंग नहीं मिली।',
    failed: 'अपने आप OCR करने का चुनाव सेव नहीं हुआ।',
    folderChanged: 'फ़ोल्डर या OCR का चुनाव बदल गया है। मौजूदा सेटिंग देखकर फिर से कोशिश करें।',
    retry: 'OCR सेटिंग फिर देखें'
  }
} satisfies ScreenCatalogue<keyof typeof WATCHED_OCR_EN>

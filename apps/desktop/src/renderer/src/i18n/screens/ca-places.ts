import { useLocale } from '../locale-context'
import { screenText, type ScreenCatalogue } from './types'

const en = {
  title: 'Places in news',
  intro: 'Build your own local place list from dated headlines.',
  open: 'Open places in news',
  close: 'Close places in news',
  disclaimer:
    'Owner-entered coordinates, not verified geography. No map service, geocoding or location inference is used.',
  refresh: 'Refresh saved pins',
  headline: 'Saved headline',
  chooseHeadline: 'Choose a dated headline from the digest',
  name: 'Place name',
  latitude: 'Latitude',
  latitudeRange: '−90 to 90',
  longitude: 'Longitude',
  longitudeRange: '−180 to 180',
  confirm: 'These are my chosen coordinates, not a verified location.',
  save: 'Save owner pin',
  loading: 'Loading saved pins…',
  empty: 'No saved place pins.',
  list: 'Saved place pins',
  outside: 'Outside map',
  coordinates: '{latitude}° latitude · {longitude}° longitude',
  removeName: 'Remove {name}',
  remove: 'Remove pin',
  sourceChanged: '{title} (Saved source changed or missing)',
  confirmRemove: 'Confirm remove pin',
  cancelRemove: 'Cancel removal',
  invalidDate: 'Unrecognised saved date',
  loadError: 'Could not load local place pins.',
  saveError: 'Pin was not confirmed. Reopen the saved headline or check for a duplicate.',
  removeError: 'Removal was not confirmed. Refresh the saved pins before retrying.',
  map: 'India state outlines and numbered saved places',
  mapCaption:
    'India · DataMeet India community, Admin2 b3fbbde · CC BY 4.0. Simplified state and territory outlines only, not official boundaries. Numbers match the list below; points may overlap.'
}
const hi: typeof en = {
  title: 'समाचार में स्थान',
  intro: 'तारीख वाली सुर्खियों से अपनी स्थानीय स्थान सूची बनाएँ।',
  open: 'समाचार में स्थान खोलें',
  close: 'समाचार में स्थान बंद करें',
  disclaimer:
    'मालिक द्वारा डाले गए निर्देशांक, सत्यापित भूगोल नहीं। कोई मानचित्र सेवा, जियोकोडिंग या स्थान का अनुमान इस्तेमाल नहीं होता।',
  refresh: 'सहेजे गए पिन फिर लोड करें',
  headline: 'सहेजी गई सुर्खी',
  chooseHeadline: 'सार से तारीख वाली सुर्खी चुनें',
  name: 'स्थान का नाम',
  latitude: 'अक्षांश',
  latitudeRange: '−90 से 90',
  longitude: 'देशांतर',
  longitudeRange: '−180 से 180',
  confirm: 'ये मेरे चुने हुए निर्देशांक हैं, सत्यापित स्थान नहीं।',
  save: 'मालिक का पिन सहेजें',
  loading: 'सहेजे गए पिन लोड हो रहे हैं…',
  empty: 'कोई स्थान पिन सहेजा नहीं गया।',
  list: 'सहेजे गए स्थान पिन',
  outside: 'मानचित्र से बाहर',
  coordinates: '{latitude}° अक्षांश · {longitude}° देशांतर',
  removeName: '{name} हटाएँ',
  remove: 'पिन हटाएँ',
  sourceChanged: '{title} (सहेजा गया स्रोत बदल गया है या उपलब्ध नहीं है)',
  confirmRemove: 'पिन हटाने की पुष्टि करें',
  cancelRemove: 'हटाना रद्द करें',
  invalidDate: 'सहेजी गई तारीख पहचानी नहीं गई',
  loadError: 'स्थानीय स्थान पिन लोड नहीं हो सके।',
  saveError: 'पिन की पुष्टि नहीं हुई। सहेजी गई सुर्खी फिर खोलें या डुप्लिकेट जाँचें।',
  removeError: 'हटाने की पुष्टि नहीं हुई। फिर प्रयास करने से पहले सहेजे गए पिन फिर लोड करें।',
  map: 'भारत के राज्यों की रूपरेखा और क्रमांकित सहेजे गए स्थान',
  mapCaption:
    'भारत · DataMeet India community, Admin2 b3fbbde · CC BY 4.0. केवल राज्यों और क्षेत्रों की सरल रूपरेखा, आधिकारिक सीमाएँ नहीं। क्रमांक नीचे की सूची से मेल खाते हैं; बिंदु एक-दूसरे पर आ सकते हैं।'
}
export const CA_PLACES_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }
export type CaPlacesKey = keyof typeof en
export function useCaPlacesText(): (
  key: CaPlacesKey,
  vars?: Record<string, string | number>
) => string {
  const { locale } = useLocale()
  return (key, vars) => screenText(CA_PLACES_MESSAGES, locale, key, vars)
}

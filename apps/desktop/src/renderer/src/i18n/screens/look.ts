import type { ScreenCatalogue } from './types'

const en = {
  heading: 'Look of the app',
  graphite: 'Graphite',
  graphiteHint: 'Soft dark. The app opens in it.',
  black: 'Graphite, black',
  blackHint: 'Completely dark, for the night.',
  kaanch: 'Kaanch',
  kaanchHint: 'Light, with the academy behind glass.',
  inUse: 'in use',
  own: 'Your own colours are in use. "Undo" in Experience mods brings them back later.',
  waiting: 'A look change already waits in Experience mods below. Answer it first.',
  unread: 'The saved look could not be read. Try again when the app is ready.',
  failed: 'The look was not changed. Try again.',
  noPictures: 'The logo and photos are not on this PC yet, so the looks show only their colours.',
  missing: 'Not on this PC yet: {names}.',
  allPictures: 'The logo and both photos are in place.',
  addHint:
    'Pick emblem.svg, kaanch.jpg and graphite.jpg together. They are copied on this PC and sent nowhere.',
  addPictures: 'Add logo and photos',
  changePictures: 'Change logo and photos',
  added: 'Done. The pictures are showing now.',
  unused:
    'Not used: {names}. A file must be a picture up to 3 MB whose name begins with emblem, kaanch or graphite.',
  addFailed: 'The pictures could not be copied. Try again.',
  emblem: 'UPSC logo',
  kaanchPhoto: 'Kaanch photo',
  graphitePhoto: 'Graphite photo'
} as const

export type LookMessageKey = keyof typeof en

export const LOOK_MESSAGES: ScreenCatalogue<LookMessageKey> = {
  en,
  hi: {
    heading: 'ऐप का रूप',
    graphite: 'ग्रेफ़ाइट',
    graphiteHint: 'हल्का गहरा। ऐप इसी में खुलता है।',
    black: 'ग्रेफ़ाइट, काला',
    blackHint: 'पूरा गहरा, रात के लिए।',
    kaanch: 'काँच',
    kaanchHint: 'हल्का, काँच के पीछे अकादमी।',
    inUse: 'चालू है',
    own: 'आपके अपने रंग चालू हैं। अनुभव मॉड में "undo" उन्हें बाद में वापस लाता है।',
    waiting: 'रूप का एक बदलाव नीचे अनुभव मॉड में पहले से रुका है। पहले उसका जवाब दें।',
    unread: 'सहेजा हुआ रूप पढ़ा नहीं जा सका। ऐप तैयार होने पर फिर कोशिश करें।',
    failed: 'रूप नहीं बदला। फिर कोशिश करें।',
    noPictures: 'लोगो और फ़ोटो अभी इस पीसी पर नहीं हैं, इसलिए अभी सिर्फ़ रंग दिख रहे हैं।',
    missing: 'इस पीसी पर अभी नहीं हैं: {names}।',
    allPictures: 'लोगो और दोनों फ़ोटो लगे हुए हैं।',
    addHint:
      'emblem.svg, kaanch.jpg और graphite.jpg एक साथ चुनें। इनकी कॉपी इसी पीसी पर बनती है। इन्हें कहीं भेजा नहीं जाता।',
    addPictures: 'लोगो और फ़ोटो जोड़ें',
    changePictures: 'लोगो और फ़ोटो बदलें',
    added: 'हो गया। तस्वीरें अब दिख रही हैं।',
    unused:
      'इन फ़ाइलों का इस्तेमाल नहीं हुआ: {names}। तस्वीर 3 MB तक की हो और उसका नाम emblem, kaanch या graphite से शुरू हो।',
    addFailed: 'तस्वीरें कॉपी नहीं हो सकीं। फिर कोशिश करें।',
    emblem: 'UPSC लोगो',
    kaanchPhoto: 'काँच की फ़ोटो',
    graphitePhoto: 'ग्रेफ़ाइट की फ़ोटो'
  }
}

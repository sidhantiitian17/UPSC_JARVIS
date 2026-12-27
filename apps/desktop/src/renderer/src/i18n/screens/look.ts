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
  failed: 'The look was not changed. Try again.'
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
    failed: 'रूप नहीं बदला। फिर कोशिश करें।'
  }
}

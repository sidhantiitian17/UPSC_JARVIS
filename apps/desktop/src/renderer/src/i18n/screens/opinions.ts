import type { ScreenCatalogue } from './types'

const en = {
  regionAria: 'Private opinion bank',
  heading: 'Private opinion bank',
  intro:
    'Record your own reasoning for Mains and interview practice. Optional local PDF evidence is not fact validation. No AI, score or automatic submission. Save before leaving; unsaved editor text is not retained.',
  openButton: 'Open private opinion bank',
  newButton: 'New private opinion',
  reloadButton: 'Reload opinion bank',
  closeButton: 'Close opinion bank',
  sourceNeedsCheck: 'Source needs check',
  noAttachedSource: 'No attached source',
  openOpinion: 'Open opinion {issue}',
  editorReview: 'Review saved reasoning',
  editorNew: 'Write your own reasoning',
  fieldIssue: 'Opinion issue',
  fieldPro: 'Arguments for',
  fieldCon: 'Arguments against',
  fieldTradeoff: 'Trade-off',
  fieldConclusion: 'Reasoned conclusion',
  errorVerify:
    'Could not verify or change this private entry. Reload it before retrying. Your editor text is unchanged.',
  savedNotice: 'Private owner opinion saved.',
  sourcePendingNote:
    'Saved source locator is pending verification. No quote shown unless checked.',
  recheckSource: 'Recheck saved source',
  detachSource: 'Detach source on save',
  sourceUnverified: 'Source changed or unavailable; no quotation verified.',
  sourceWillDetach: 'Source locator will be detached only when you save.',
  chooseSourceButton: 'Choose optional local PDF source',
  sourcePdfLabel: 'Opinion source PDF',
  chooseLocalPdf: 'Choose local PDF',
  sourcePageLabel: 'Opinion source page',
  evidenceMeta: 'Verified local PDF {documentId} · page {page} · paragraph locator {chunkId}'
} as const

export type OpinionsMessageKey = keyof typeof en

const hi: Record<OpinionsMessageKey, string> = {
  regionAria: 'निजी विचार बैंक',
  heading: 'निजी विचार बैंक',
  intro:
    'Mains और इंटरव्यू अभ्यास के लिए अपने तर्क यहाँ दर्ज करें। वैकल्पिक स्थानीय PDF संदर्भ तथ्य-सत्यापन नहीं है। इसमें AI, स्कोर या स्वतः सबमिशन नहीं है। बाहर जाने से पहले सहेजें; बिना सहेजा गया पाठ सुरक्षित नहीं रहता।',
  openButton: 'निजी विचार बैंक खोलें',
  newButton: 'नया निजी विचार',
  reloadButton: 'विचार बैंक फिर से लोड करें',
  closeButton: 'विचार बैंक बंद करें',
  sourceNeedsCheck: 'स्रोत जाँच आवश्यक',
  noAttachedSource: 'कोई स्रोत संलग्न नहीं',
  openOpinion: 'विचार खोलें: {issue}',
  editorReview: 'सहेजा गया तर्क देखें',
  editorNew: 'अपना तर्क लिखें',
  fieldIssue: 'विचार का विषय',
  fieldPro: 'पक्ष में तर्क',
  fieldCon: 'विपक्ष में तर्क',
  fieldTradeoff: 'संतुलन / समझौता',
  fieldConclusion: 'तर्कसंगत निष्कर्ष',
  errorVerify:
    'इस निजी प्रविष्टि की पुष्टि या बदलाव नहीं हो सका। फिर से प्रयास करने से पहले इसे रीलोड करें। आपका संपादक पाठ अपरिवर्तित है।',
  savedNotice: 'निजी विचार सहेजा गया।',
  sourcePendingNote:
    'सहेजे गए स्रोत की पुष्टि बाकी है। जाँच के बिना कोई उद्धरण नहीं दिखाया जाएगा।',
  recheckSource: 'सहेजा गया स्रोत फिर से जाँचें',
  detachSource: 'सहेजते समय स्रोत हटाएँ',
  sourceUnverified: 'स्रोत बदल गया है या उपलब्ध नहीं है; कोई उद्धरण सत्यापित नहीं हुआ।',
  sourceWillDetach: 'स्रोत केवल सहेजने पर हटाया जाएगा।',
  chooseSourceButton: 'वैकल्पिक स्थानीय PDF स्रोत चुनें',
  sourcePdfLabel: 'विचार स्रोत PDF',
  chooseLocalPdf: 'स्थानीय PDF चुनें',
  sourcePageLabel: 'विचार स्रोत पृष्ठ',
  evidenceMeta: 'सत्यापित स्थानीय PDF {documentId} · पृष्ठ {page} · अनुच्छेद लोकेटर {chunkId}'
}

export const OPINIONS_MESSAGES: ScreenCatalogue<OpinionsMessageKey> = { en, hi }

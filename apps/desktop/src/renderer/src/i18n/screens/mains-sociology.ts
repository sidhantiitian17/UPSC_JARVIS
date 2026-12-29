import type { ScreenCatalogue } from './types'

const en = {
  loadError: 'Thinker templates could not load. Your notes are unchanged.',
  scaffoldTitle: 'Sociology I/II answer scaffold',
  scaffoldIntro:
    'Work through the question with writing prompts, then optionally append your own notes to the unsaved answer. No model, fact, scholar attribution, official answer or score is supplied. Use only the sections that are relevant.',
  paperDirective: 'Choose paper and directive',
  paperLabel: 'Sociology paper',
  paperI: 'Paper I · Concepts and theory',
  paperII: 'Paper II · Indian society',
  directiveLabel: 'Sociology directive',
  directiveChoose: 'Choose a directive',
  templates: 'Load thinker templates and rubric snapshot',
  templateLabel: 'Thinker template (title only)',
  noTemplate: 'No template heading',
  rubricCaution:
    'Self-review only, not an official marking scheme. Later rubric edits do not change this snapshot; load again to refresh it.',
  notes: 'Your optional notes',
  appendPreview: 'Exact append preview',
  emptyPreview: 'No owner-written notes to append.',
  capacity: 'This preview does not fit the current draft.',
  appendConsent: 'Append this preview to my unsaved answer. I will review it as my own writing.',
  appendScaffold: 'Append scaffold to unsaved answer',
  clear: 'Clear scaffold notes',
  scaffoldDisclaimer:
    'Changing any note, paper, directive or template clears append consent. This template does not verify your factual claims or sources, save a draft or submit an answer. Save draft and Finish answer remain separate owner actions. Session notes disappear when you leave the draft.',
  scaffoldRegion: 'Owner-written Sociology answer scaffold',
  previewLabel: 'Owner notes preview',
  manualDirective: 'Choose the directive manually; no clear single leading directive was detected.',
  suggestion:
    'Possible leading directive: {directive}. Confirm it yourself; text matching is not semantic interpretation.',
  rubricRevision: '{label} · revision {revision}',
  characters: '{count} characters · {remaining} available in the unsaved answer',
  concept: 'Concept',
  argument: 'Theorist or argument',
  counterpoint: 'Counterpoint',
  context: 'Indian context',
  conclusion: 'Conclusion',
  roleTheory: 'Theory / thinker',
  roleCounter: 'Optional counterpoint',
  roleContext: 'Indian context (Paper II)',
  mappingChanged: 'Current mapping, paper, source or review changed. Check again.',
  appended:
    'Current source editions rechecked. Your own note was appended; its claims were not verified. Review the unsaved answer; Save draft remains separate.',
  groundedRegion: 'Grounded Sociology source scaffold',
  groundedHeading: 'Grounded local thinker / context comparison',
  loadMapped: 'Load mapped Sociology topics',
  chooseMapped: 'Choose a mapped topic',
  verify: 'Verify selected local passages',
  checking: 'Checking local Sociology sources…',
  ownNote: 'Your short own note',
  ownConsent: 'I reviewed this own note and want to append only my writing, not automatic quotes.',
  appendOwn: 'Recheck sources and append own note',
  privacyUnavailable: 'Private source state unavailable until deletion is resolved.',
  editorUnavailable: 'Source review unavailable until the answer editor is active.',
  ownerReviewed: 'owner reviewed',
  notReviewedRoster: 'unreviewed roster',
  reviewedByOwner: 'reviewed by owner',
  notReviewedSyllabus: 'unreviewed syllabus roster',
  sourceInstructions:
    'Choose your own source roles from mapped Paper {paper} topics, with Paper II Indian context. Owner mapping and local PDF proof are not scholar attribution, factual verification, official answer or grade.',
  sourceMeta: 'Paper {paper} · {review} · PDF {doc}, page {page} · edition {edition}…'
} as const

export type MainsSociologyMessageKey = keyof typeof en

const hi: Record<MainsSociologyMessageKey, string> = {
  loadError: 'विचारक टेम्पलेट लोड नहीं हुए। आपके नोट्स नहीं बदले।',
  scaffoldTitle: 'Sociology I/II उत्तर की रूपरेखा',
  scaffoldIntro:
    'लेखन संकेतों से प्रश्न पर काम करें, फिर चाहें तो अपने नोट्स बिना सहेजे उत्तर में जोड़ें। कोई मॉडल, तथ्य, विद्वान का श्रेय, आधिकारिक उत्तर या अंक नहीं दिए जाते। केवल प्रासंगिक भागों का उपयोग करें।',
  paperDirective: 'पेपर और निर्देश शब्द चुनें',
  paperLabel: 'Sociology पेपर',
  paperI: 'Paper I · अवधारणाएँ और सिद्धांत',
  paperII: 'Paper II · भारतीय समाज',
  directiveLabel: 'निर्देश शब्द',
  directiveChoose: 'निर्देश शब्द चुनें',
  templates: 'विचारक टेम्पलेट और रूब्रिक की वर्तमान प्रति लोड करें',
  templateLabel: 'विचारक टेम्पलेट (केवल शीर्षक)',
  noTemplate: 'टेम्पलेट शीर्षक नहीं',
  rubricCaution:
    'केवल स्वयं की समीक्षा के लिए, आधिकारिक अंक योजना नहीं। रूब्रिक में आगे के बदलाव इस प्रति को नहीं बदलते; नई प्रति के लिए फिर लोड करें।',
  notes: 'आपके वैकल्पिक नोट्स',
  appendPreview: 'जोड़ने का सटीक पूर्वावलोकन',
  emptyPreview: 'जोड़ने के लिए आपके लिखे नोट्स नहीं हैं।',
  capacity: 'यह पूर्वावलोकन वर्तमान ड्राफ्ट की सीमा में नहीं आता।',
  appendConsent:
    'इस पूर्वावलोकन को मेरे बिना सहेजे उत्तर में जोड़ें। मैं इसे अपने लेखन के रूप में जाँचूँगा।',
  appendScaffold: 'रूपरेखा बिना सहेजे उत्तर में जोड़ें',
  clear: 'रूपरेखा के नोट्स हटाएँ',
  scaffoldDisclaimer:
    'किसी नोट, पेपर, निर्देश शब्द या टेम्पलेट में बदलाव जोड़ने की सहमति हटाता है। यह टेम्पलेट आपके तथ्यों या स्रोतों को प्रमाणित नहीं करता, ड्राफ्ट नहीं सहेजता और उत्तर जमा नहीं करता। ड्राफ्ट सहेजना और उत्तर पूरा करना आपके अलग-अलग कदम हैं। ड्राफ्ट छोड़ते ही सत्र के नोट्स हट जाते हैं।',
  scaffoldRegion: 'स्वयं लिखी Sociology उत्तर की रूपरेखा',
  previewLabel: 'अपने नोट्स का पूर्वावलोकन',
  manualDirective: 'निर्देश शब्द स्वयं चुनें; कोई एक स्पष्ट शुरुआती निर्देश शब्द नहीं मिला।',
  suggestion:
    'संभावित शुरुआती निर्देश शब्द: {directive}। स्वयं पुष्टि करें; शब्द मिलना अर्थ की व्याख्या नहीं है।',
  rubricRevision: '{label} · संशोधन {revision}',
  characters: '{count} अक्षर · बिना सहेजे उत्तर में {remaining} उपलब्ध',
  concept: 'अवधारणा',
  argument: 'विचारक या तर्क',
  counterpoint: 'प्रतितर्क',
  context: 'भारतीय संदर्भ',
  conclusion: 'निष्कर्ष',
  roleTheory: 'सिद्धांत / विचारक',
  roleCounter: 'वैकल्पिक प्रतितर्क',
  roleContext: 'भारतीय संदर्भ (Paper II)',
  mappingChanged: 'वर्तमान मैपिंग, पेपर, स्रोत या समीक्षा बदल गई। फिर जाँचें।',
  appended:
    'मौजूदा स्रोत संस्करण फिर जाँचे गए। आपका अपना नोट जोड़ा गया; उसके दावों की पुष्टि नहीं हुई। बिना सहेजे उत्तर की समीक्षा करें; ड्राफ्ट अलग से सहेजें।',
  groundedRegion: 'स्रोत-आधारित Sociology रूपरेखा',
  groundedHeading: 'स्थानीय विचारक और संदर्भ की स्रोत-आधारित तुलना',
  loadMapped: 'मैप किए Sociology विषय लोड करें',
  chooseMapped: 'मैप किया विषय चुनें',
  verify: 'चुने गए स्थानीय अंश जाँचें',
  checking: 'स्थानीय Sociology स्रोत जाँचे जा रहे हैं…',
  ownNote: 'अपना संक्षिप्त नोट',
  ownConsent: 'मैंने अपना नोट जाँचा है और केवल अपना लेखन जोड़ना चाहता हूँ, अपने आप उद्धरण नहीं।',
  appendOwn: 'स्रोत फिर जाँचें और अपना नोट जोड़ें',
  privacyUnavailable: 'हटाने की प्रक्रिया पूरी होने तक निजी स्रोत की स्थिति उपलब्ध नहीं है।',
  editorUnavailable: 'उत्तर संपादक सक्रिय होने तक स्रोत समीक्षा उपलब्ध नहीं है।',
  ownerReviewed: 'आपने जाँचा',
  notReviewedRoster: 'सूची की समीक्षा नहीं हुई',
  reviewedByOwner: 'आपने जाँचा',
  notReviewedSyllabus: 'सिलेबस सूची की समीक्षा नहीं हुई',
  sourceInstructions:
    'मैप किए Paper {paper} विषयों में से अपने स्रोतों की भूमिकाएँ चुनें, और Paper II का भारतीय संदर्भ लें। आपकी मैपिंग और स्थानीय PDF प्रमाण विद्वान का श्रेय, तथ्य की पुष्टि, आधिकारिक उत्तर या ग्रेड नहीं हैं।',
  sourceMeta: 'Paper {paper} · {review} · PDF {doc}, पेज {page} · संस्करण {edition}…'
}

export const MAINS_SOCIOLOGY_MESSAGES: ScreenCatalogue<MainsSociologyMessageKey> = { en, hi }

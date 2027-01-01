import type { ScreenCatalogue } from './types'

const en = {
  paperError:
    'Could not verify the full paper. Reload saved state before retrying; unsaved editor text is unchanged.',
  paperHeading: 'Full-length GS paper practice',
  paperIntro:
    'Your own exact 20 bank questions · 250 marks · one continuous 180-minute clock. Separate private paper artifact, not an official paper, score or automatic evaluation.',
  paperOpen: 'Open full-paper practice',
  paperBusy: 'Reading or saving the local paper…',
  paperReload: 'Reload full-paper practice',
  paperChoose: 'Choose your own full paper',
  paperLoadBank: 'Load saved bank questions',
  paperLoadMore: 'Load more saved bank questions',
  paperPicked: 'Selected questions in paper order',
  paperLacks:
    'If your bank lacks ten distinct questions of each mark format, add owner-authorized questions in the question bank. No questions will be fabricated.',
  paperStartConsent:
    'Start the continuous 180-minute paper clock now. Restart cannot recreate a timed clock.',
  paperStart: 'Start full paper',
  paperHistory: 'Saved full-paper history',
  paperClockEnded:
    'Displayed time ended. Server clock is authoritative; refresh to review status. Unsaved text is not included in retained drafts.',
  paperBlocked:
    'A frozen bank question changed or was deleted. Saved paper drafts remain, but writing and finishing are blocked. Discard only if you choose to delete the paper.',
  paperClockNote:
    'Countdown is a local display estimate of the server clock. A forward device-clock adjustment can end the paper early; a rollback cannot restore lost time. No per-question timers or automatic submission. Save each answer before switching questions.',
  paperOlderNote:
    'The saved paper changed. This unsaved text is kept separately for you to copy, but cannot overwrite a newer saved draft. Discard it explicitly before editing or finishing.',
  paperDiscardOlder: 'Discard older unsaved text',
  paperSessionNote:
    'Unsaved editor text is kept only in this app session across navigation. It is not in backups and is lost on app close, privacy changes or explicit discard.',
  paperSave: 'Save answer draft',
  paperSaveRevisit: 'Save and mark for revisit',
  paperConfirmDiscard: 'Confirm discard unsaved editor text',
  paperKeepEditing: 'Keep editing',
  paperDiscardChanges: 'Discard unsaved editor changes',
  paperRefresh: 'Refresh saved paper and clock',
  paperFinishConsent:
    'Finish this paper using only its retained saved answers, including blank or skipped slots. No score will be calculated.',
  paperFinish: 'Finish full paper',
  paperNew: 'New paper selection',
  paperDeleteConsent:
    'Delete this private paper artifact and its retained draft answers. Bank questions stay.',
  paperDelete: 'Delete full paper',
  paperDraft: 'Paper answer draft',
  paperTimer: 'Full paper time remaining',
  paperNavigator: 'Paper question navigator',
  paperRecoveredAria: 'Recovered unsaved text from older paper revision',
  paperOlderDraft: 'Older unsaved paper text',
  paperRecovered: 'Recovered paper · no timed countdown can be reconstructed',
  paperExpired: 'Paper time ended · retained drafts only',
  paperTimed: 'Full paper · one continuous clock',
  paperRevisit: ' · Marked for revisit',
  paperUnsaved: 'Unsaved editor text. Save before switching, or explicitly discard local changes.',
  paperSaved: 'Saved answer state.',
  paperFinishTimed: 'timed',
  paperFinishExpired: 'expired',
  paperFinishRecovered: 'recovered',
  paperFinished: 'Finished paper · preserved {kind} artifact',
  paperCounts:
    '{ten}/10 ten-mark questions · {fifteen}/10 fifteen-mark questions selected. The order selected is the paper order.',
  paperBankQuestion: '{prompt} · {marks} marks · {topic}',
  paperPickedQuestion: '{prompt} ({marks} marks)',
  paperHistoryOpen: 'Open paper {date} ({kind})',
  paperQuestion: 'Question {number} · {marks} marks · {topic}',
  paperNavQuestion: 'Question {number}, {marks} marks',
  paperNavRevisit: ', revisit',
  paperNavSaved: ', draft saved',
  paperAuthored: 'manual-authored',
  paperSupplied: 'manual-supplied',
  paperSheetTitle: 'Civil Services (Main) Examination — practice paper',
  paperSheetSubtitle: 'General Studies',
  paperSheetNote:
    'Your own practice paper assembled from your question bank — not an official UPSC paper.',
  paperTimeAllowed: 'Time Allowed',
  paperTimeValue: 'Three Hours',
  paperMaxMarks: 'Maximum Marks',
  paperInstructionsHeading: 'Instructions',
  paperInstructionCount:
    'There are TWENTY questions in this paper, printed in the order you selected them.',
  paperInstructionWords:
    'Word limit in questions, wherever specified, should be adhered to: 150 words for a 10-mark question, 250 words for a 15-mark question.',
  paperInstructionMarks: 'Marks allotted to each question are indicated against it.',
  paperAnswerInWords: '(Answer in {words} words)',
  paperSheetAria: 'Question paper'
} as const

export type MainsFullPaperMessageKey = keyof typeof en

const hi: Record<MainsFullPaperMessageKey, string> = {
  paperError:
    'पूरे पेपर की पुष्टि नहीं हो सकी। फिर प्रयास करने से पहले सहेजी गई स्थिति फिर लोड करें; बिना सहेजा गया आपका पाठ बदला नहीं है।',
  paperHeading: 'पूरी अवधि का GS पेपर अभ्यास',
  paperIntro:
    'बैंक से आपके चुने हुए सटीक 20 प्रश्न · 250 अंक · लगातार चलने वाली 180 मिनट की घड़ी। अलग निजी अभ्यास पेपर, आधिकारिक पेपर, स्कोर या स्वतः मूल्यांकन नहीं।',
  paperOpen: 'पूरे पेपर का अभ्यास खोलें',
  paperBusy: 'स्थानीय पेपर पढ़ा या सहेजा जा रहा है…',
  paperReload: 'पूरे पेपर का अभ्यास फिर लोड करें',
  paperChoose: 'अपना पूरा पेपर चुनें',
  paperLoadBank: 'बैंक के सहेजे गए प्रश्न लोड करें',
  paperLoadMore: 'बैंक के और सहेजे गए प्रश्न लोड करें',
  paperPicked: 'चुने हुए प्रश्न पेपर के क्रम में',
  paperLacks:
    'यदि बैंक में हर अंक प्रारूप के दस अलग प्रश्न नहीं हैं, तो अपनी अधिकृत सामग्री के प्रश्न बैंक में जोड़ें। कोई प्रश्न गढ़ा नहीं जाएगा।',
  paperStartConsent:
    'पेपर की लगातार 180 मिनट की घड़ी अभी शुरू करें। ऐप फिर शुरू होने से समयबद्ध घड़ी दोबारा नहीं बन सकती।',
  paperStart: 'पूरा पेपर शुरू करें',
  paperHistory: 'सहेजे गए पूरे पेपर का इतिहास',
  paperClockEnded:
    'दिखाया गया समय समाप्त हुआ। सर्वर की घड़ी मान्य है; स्थिति जाँचने के लिए रीफ़्रेश करें। बिना सहेजा गया पाठ सुरक्षित ड्राफ्ट में नहीं है।',
  paperBlocked:
    'बैंक का एक स्थिर किया गया प्रश्न बदल गया या हट गया है। सहेजे गए पेपर ड्राफ्ट बने हैं, लेकिन लिखना और समाप्त करना बंद है। केवल तभी हटाएँ जब वास्तव में पेपर मिटाना हो।',
  paperClockNote:
    'उलटी गिनती सर्वर घड़ी का स्थानीय अनुमान है। उपकरण की घड़ी आगे करने से पेपर जल्दी समाप्त हो सकता है; पीछे करने से बीता समय नहीं लौटता। अलग प्रश्न टाइमर या स्वतः जमा नहीं। प्रश्न बदलने से पहले हर उत्तर सहेजें।',
  paperOlderNote:
    'सहेजा गया पेपर बदल गया है। पुराना बिना सहेजा पाठ कॉपी करने के लिए अलग रखा है, पर वह नए ड्राफ्ट को बदल नहीं सकता। संपादन या समाप्त करने से पहले स्पष्ट रूप से इसे हटाएँ।',
  paperDiscardOlder: 'पुराना बिना सहेजा पाठ हटाएँ',
  paperSessionNote:
    'बिना सहेजा संपादित पाठ स्क्रीन बदलने पर केवल ऐप के इसी सत्र में रहता है। बैकअप में नहीं होता; ऐप बंद करने, गोपनीयता बदलाव या स्पष्ट हटाने पर मिट जाता है।',
  paperSave: 'उत्तर का ड्राफ्ट सहेजें',
  paperSaveRevisit: 'सहेजें और दोबारा देखने के लिए चिह्नित करें',
  paperConfirmDiscard: 'बिना सहेजा संपादित पाठ हटाने की पुष्टि करें',
  paperKeepEditing: 'संपादन जारी रखें',
  paperDiscardChanges: 'बिना सहेजे बदलाव हटाएँ',
  paperRefresh: 'सहेजा गया पेपर और घड़ी फिर लोड करें',
  paperFinishConsent:
    'केवल सुरक्षित सहेजे उत्तरों, खाली या छोड़े गए प्रश्नों समेत, से यह पेपर समाप्त करें। कोई स्कोर नहीं निकाला जाएगा।',
  paperFinish: 'पूरा पेपर समाप्त करें',
  paperNew: 'नया पेपर चुनें',
  paperDeleteConsent:
    'इस निजी अभ्यास पेपर और इसके सुरक्षित ड्राफ्ट उत्तर हटाएँ। बैंक के प्रश्न बने रहेंगे।',
  paperDelete: 'पूरा पेपर हटाएँ',
  paperDraft: 'पेपर उत्तर का ड्राफ्ट',
  paperTimer: 'पूरे पेपर का शेष समय',
  paperNavigator: 'पेपर प्रश्न चयन',
  paperRecoveredAria: 'पुराने पेपर संशोधन से मिला बिना सहेजा पाठ',
  paperOlderDraft: 'पुराना बिना सहेजा पेपर पाठ',
  paperRecovered: 'वापस पाया गया पेपर · समय की उलटी गिनती दोबारा नहीं बन सकती',
  paperExpired: 'पेपर का समय समाप्त हुआ · केवल सुरक्षित ड्राफ्ट',
  paperTimed: 'पूरा पेपर · एक लगातार चलने वाली घड़ी',
  paperRevisit: ' · दोबारा देखने के लिए चिह्नित',
  paperUnsaved:
    'बिना सहेजा संपादित पाठ। प्रश्न बदलने से पहले सहेजें या स्पष्ट रूप से स्थानीय बदलाव हटाएँ।',
  paperSaved: 'उत्तर की स्थिति सहेजी गई।',
  paperFinishTimed: 'समयबद्ध',
  paperFinishExpired: 'समय समाप्त',
  paperFinishRecovered: 'वापस पाया गया',
  paperFinished: 'पेपर समाप्त · {kind} रूप में सुरक्षित',
  paperCounts:
    '{ten}/10 दस अंक वाले प्रश्न · {fifteen}/10 पंद्रह अंक वाले प्रश्न चुने गए। चयन का क्रम ही पेपर का क्रम है।',
  paperBankQuestion: '{prompt} · {marks} अंक · {topic}',
  paperPickedQuestion: '{prompt} ({marks} अंक)',
  paperHistoryOpen: 'पेपर खोलें {date} ({kind})',
  paperQuestion: 'प्रश्न {number} · {marks} अंक · {topic}',
  paperNavQuestion: 'प्रश्न {number}, {marks} अंक',
  paperNavRevisit: ', दोबारा देखें',
  paperNavSaved: ', ड्राफ्ट सहेजा गया',
  paperAuthored: 'स्वयं लिखा',
  paperSupplied: 'स्वयं दिया गया',
  paperSheetTitle: 'सिविल सेवा (मुख्य) परीक्षा — अभ्यास प्रश्नपत्र',
  paperSheetSubtitle: 'सामान्य अध्ययन',
  paperSheetNote:
    'आपके प्रश्न बैंक से बना आपका अपना अभ्यास प्रश्नपत्र — यह आधिकारिक UPSC प्रश्नपत्र नहीं है।',
  paperTimeAllowed: 'समय',
  paperTimeValue: 'तीन घंटे',
  paperMaxMarks: 'अधिकतम अंक',
  paperInstructionsHeading: 'निर्देश',
  paperInstructionCount: 'इस प्रश्नपत्र में बीस प्रश्न हैं, आपके चुने हुए क्रम में छपे हैं।',
  paperInstructionWords:
    'प्रश्नों में जहाँ शब्द-सीमा दी गई है, उसका पालन करें: 10 अंक के प्रश्न के लिए 150 शब्द, 15 अंक के प्रश्न के लिए 250 शब्द।',
  paperInstructionMarks: 'प्रत्येक प्रश्न के लिए निर्धारित अंक उसके सामने दिए गए हैं।',
  paperAnswerInWords: '(उत्तर {words} शब्दों में दें)',
  paperSheetAria: 'प्रश्नपत्र'
}

export const MAINS_FULL_PAPER_MESSAGES: ScreenCatalogue<MainsFullPaperMessageKey> = { en, hi }

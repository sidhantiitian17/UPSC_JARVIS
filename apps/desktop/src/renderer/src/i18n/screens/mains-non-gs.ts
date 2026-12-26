import type { ScreenCatalogue } from './types'

const en = {
  nonGsError:
    'Could not verify the local non-GS paper. Refresh saved state; unsaved editor text is unchanged.',
  nonGsSetupAria: 'Selected private non-GS prompts',
  nonGsSetupHeading: 'Enter your selected private prompts',
  nonGsSetupIntro:
    'Only selected parts from the validated owner manifest are needed. Enter your own or authorized text. A media label is an opaque reminder to use your own copy outside the app, never a file path, URL fetch or attachment.',
  nonGsAvailableConsent:
    'I have the private edition and all required media available to me; I may use this material privately.',
  nonGsPreview: 'Preview exact non-GS paper',
  nonGsReview: 'Review the exact selected paper',
  nonGsDigestLabel: 'No timer has started. Preview digest:',
  nonGsStartConsent:
    'Start the continuous 180-minute paper clock now using this exact private preview; I confirm private use.',
  nonGsStart: 'Start non-GS paper',
  nonGsSelectedPart: 'Selected part to prepare',
  nonGsMediaExample: 'e.g. My printed diagram',
  nonGsEnteredCount: '{entered}/{total} prompts entered · {marks} marks',
  nonGsPart: '{part} · {marks} marks',
  nonGsPrompt: 'Prompt {part}',
  nonGsMedia: 'Optional media label {part}',
  nonGsOwnerMedia: 'Owner media label: {name}',
  nonGsUnopenedMedia: 'Owner media label: {name} (not opened or verified)',
  nonGsEntered: ' · entered',
  nonGsRevisit: ' · revisit',
  nonGsSavedSlot: ' · saved',
  nonGsHeading: 'Non-GS timed practice',
  nonGsIntro:
    'Practice your own qualifying Hindi/English, Sociology I/II or supported two-section Essay paper. No official content supplied. One server-authoritative three-hour clock. No score is calculated.',
  nonGsOpen: 'Open non-GS timed practice',
  nonGsChecking: 'Checking local paper…',
  nonGsReload: 'Reload non-GS saved state',
  nonGsOlderNote:
    'This unsaved text belongs to a different, changed or no longer timed paper. It cannot overwrite retained answers; copy it privately or discard it explicitly.',
  nonGsDiscardOlder: 'Discard older unsaved non-GS text',
  nonGsNeedFormat:
    'To create a paper, first validate your own format in the workshop above. Saved papers can be reopened without entering a new manifest.',
  nonGsUncertain: 'Saved clock and revision are uncertain. Refresh before editing or finishing.',
  nonGsEnded:
    'Displayed time ended. Refresh the server clock. Unsaved text is not a retained answer.',
  nonGsClockNote:
    'Time is a conservative local display estimate only. Restart cannot reconstruct a timed session. No automatic submission. Save before switching parts.',
  nonGsSave: 'Save non-GS answer draft',
  nonGsSaveRevisit: 'Save and mark non-GS part for revisit',
  nonGsDiscardConfirmation: 'Confirm discard unsaved non-GS answer',
  nonGsKeep: 'Keep unsaved text',
  nonGsDiscard: 'Discard unsaved non-GS answer',
  nonGsRefresh: 'Refresh non-GS paper and clock',
  nonGsFinishConsent: 'Finish with retained answers only; blank or skipped parts remain, no score.',
  nonGsFinish: 'Finish non-GS paper',
  nonGsDeleteConsent: 'Delete this private paper and its retained answers.',
  nonGsDelete: 'Delete non-GS paper',
  nonGsBack: 'Back to paper selection',
  nonGsOlderDraft: 'Older unsaved non-GS text',
  nonGsTimer: 'Non-GS paper time remaining',
  nonGsCurrentPart: 'Current answer part',
  nonGsDraft: 'Non-GS answer draft',
  nonGsTimed: 'Continuous paper clock',
  nonGsRecovered: 'Recovered — no timed editing',
  nonGsExpired: 'Expired — retained drafts only',
  nonGsDirty: 'Unsaved answer text.',
  nonGsSaved: 'Retained saved answer.',
  nonGsSessionNote:
    'Unsaved text remains only in this app session across navigation, not in backups or after close/privacy actions.',
  nonGsFinishTimed: 'timed',
  nonGsFinishExpired: 'expired',
  nonGsFinishRecovered: 'recovered',
  nonGsFinished: 'Finished — {kind} artifact',
  nonGsHistory: 'Open saved {paper} {year} ({date})'
} as const

export type MainsNonGsMessageKey = keyof typeof en

const hi: Record<MainsNonGsMessageKey, string> = {
  nonGsError:
    'स्थानीय Non-GS पेपर की पुष्टि नहीं हुई। सहेजी गई स्थिति फिर लोड करें; बिना सहेजा पाठ बदला नहीं है।',
  nonGsSetupAria: 'चुने गए निजी Non-GS प्रश्न',
  nonGsSetupHeading: 'अपने चुने गए निजी प्रश्न दर्ज करें',
  nonGsSetupIntro:
    'अपने जाँचे गए प्रारूप के केवल चुने हुए भाग चाहिए। स्वयं का या अधिकृत पाठ दर्ज करें। मीडिया नाम ऐप के बाहर अपनी प्रति देखने का निजी संकेत है, फ़ाइल पथ, URL डाउनलोड या अटैचमेंट नहीं।',
  nonGsAvailableConsent:
    'मेरे पास निजी संस्करण और सभी आवश्यक मीडिया उपलब्ध हैं; मुझे इस सामग्री के निजी उपयोग की अनुमति है।',
  nonGsPreview: 'सटीक Non-GS पेपर का पूर्वावलोकन',
  nonGsReview: 'सटीक चुना गया पेपर जाँचें',
  nonGsDigestLabel: 'कोई टाइमर शुरू नहीं हुआ। पूर्वावलोकन हैश:',
  nonGsStartConsent:
    'इसी सटीक निजी पूर्वावलोकन से लगातार 180 मिनट की पेपर घड़ी अभी शुरू करें; मैं निजी उपयोग की पुष्टि करता हूँ।',
  nonGsStart: 'Non-GS पेपर शुरू करें',
  nonGsSelectedPart: 'तैयार करने के लिए चुना भाग',
  nonGsMediaExample: 'जैसे मेरा मुद्रित आरेख',
  nonGsEnteredCount: '{entered}/{total} प्रश्न दर्ज · {marks} अंक',
  nonGsPart: '{part} · {marks} अंक',
  nonGsPrompt: 'प्रश्न {part}',
  nonGsMedia: 'वैकल्पिक मीडिया नाम {part}',
  nonGsOwnerMedia: 'आपका मीडिया नाम: {name}',
  nonGsUnopenedMedia: 'आपका मीडिया नाम: {name} (खोला या जाँचा नहीं गया)',
  nonGsEntered: ' · दर्ज',
  nonGsRevisit: ' · दोबारा देखें',
  nonGsSavedSlot: ' · सहेजा गया',
  nonGsHeading: 'Non-GS समयबद्ध अभ्यास',
  nonGsIntro:
    'अपना क्वालिफाइंग हिंदी/English, Sociology I/II या समर्थित दो-सेक्शन Essay पेपर अभ्यास करें। कोई आधिकारिक सामग्री यहाँ उपलब्ध नहीं है। सर्वर की मान्य तीन घंटे की घड़ी। कोई स्कोर नहीं निकाला जाता।',
  nonGsOpen: 'Non-GS समयबद्ध अभ्यास खोलें',
  nonGsChecking: 'स्थानीय पेपर जाँचा जा रहा है…',
  nonGsReload: 'Non-GS की सहेजी स्थिति फिर लोड करें',
  nonGsOlderNote:
    'यह बिना सहेजा पाठ किसी दूसरे, बदले या समय समाप्त हुए पेपर का है। इससे सुरक्षित उत्तर नहीं बदल सकते; इसे निजी रूप से कॉपी करें या स्पष्ट रूप से हटाएँ।',
  nonGsDiscardOlder: 'पुराना बिना सहेजा Non-GS पाठ हटाएँ',
  nonGsNeedFormat:
    'पेपर बनाने के लिए पहले ऊपर अपना प्रारूप जाँचें। सहेजे गए पेपर नया प्रारूप दर्ज किए बिना फिर खोले जा सकते हैं।',
  nonGsUncertain:
    'सहेजी घड़ी और संशोधन की स्थिति अनिश्चित है। संपादन या समाप्त करने से पहले रीफ़्रेश करें।',
  nonGsEnded:
    'दिखाया गया समय समाप्त हुआ। सर्वर की घड़ी फिर लोड करें। बिना सहेजा पाठ सुरक्षित उत्तर नहीं है।',
  nonGsClockNote:
    'समय केवल स्थानीय सावधान प्रदर्शन अनुमान है। ऐप फिर शुरू करने से समयबद्ध सत्र दोबारा नहीं बन सकता। स्वतः जमा नहीं होता। भाग बदलने से पहले सहेजें।',
  nonGsSave: 'Non-GS उत्तर का ड्राफ्ट सहेजें',
  nonGsSaveRevisit: 'Non-GS भाग सहेजें और दोबारा देखने के लिए चिह्नित करें',
  nonGsDiscardConfirmation: 'बिना सहेजा Non-GS उत्तर हटाने की पुष्टि करें',
  nonGsKeep: 'बिना सहेजा पाठ रखें',
  nonGsDiscard: 'बिना सहेजा Non-GS उत्तर हटाएँ',
  nonGsRefresh: 'Non-GS पेपर और घड़ी फिर लोड करें',
  nonGsFinishConsent:
    'केवल सुरक्षित उत्तरों के साथ समाप्त करें; खाली या छोड़े हुए भाग बने रहेंगे, कोई स्कोर नहीं।',
  nonGsFinish: 'Non-GS पेपर समाप्त करें',
  nonGsDeleteConsent: 'इस निजी पेपर और सुरक्षित उत्तरों को हटाएँ।',
  nonGsDelete: 'Non-GS पेपर हटाएँ',
  nonGsBack: 'पेपर चयन पर लौटें',
  nonGsOlderDraft: 'पुराना बिना सहेजा Non-GS पाठ',
  nonGsTimer: 'Non-GS पेपर का शेष समय',
  nonGsCurrentPart: 'वर्तमान उत्तर का भाग',
  nonGsDraft: 'Non-GS उत्तर का ड्राफ्ट',
  nonGsTimed: 'लगातार पेपर घड़ी',
  nonGsRecovered: 'वापस पाया गया — समयबद्ध संपादन नहीं',
  nonGsExpired: 'समय समाप्त — केवल सुरक्षित ड्राफ्ट',
  nonGsDirty: 'उत्तर का पाठ सहेजा नहीं गया है।',
  nonGsSaved: 'सुरक्षित सहेजा गया उत्तर।',
  nonGsSessionNote:
    'बिना सहेजा पाठ स्क्रीन बदलने पर केवल इसी ऐप सत्र में रहता है, बैकअप में या ऐप बंद/गोपनीयता कार्रवाई के बाद नहीं।',
  nonGsFinishTimed: 'समयबद्ध',
  nonGsFinishExpired: 'समय समाप्त',
  nonGsFinishRecovered: 'वापस पाया गया',
  nonGsFinished: 'समाप्त — {kind} रूप में सुरक्षित',
  nonGsHistory: 'सहेजा हुआ {paper} {year} खोलें ({date})'
}

export const MAINS_NON_GS_MESSAGES: ScreenCatalogue<MainsNonGsMessageKey> = { en, hi }

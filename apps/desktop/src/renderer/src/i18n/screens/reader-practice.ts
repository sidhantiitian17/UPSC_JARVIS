import type { ScreenCatalogue } from './types'

const en = {
  inventoryMismatch: 'The annotation inventory did not match this document. Refresh to try again.',
  inventoryLoadFailed: 'Could not load saved highlights. Refresh to try again.',
  inventoryVaultWarning: 'Your vault note was not updated.',
  inventoryDeleteFailed: 'Could not confirm deletion. Refresh before trying again.',
  inventoryRegion: 'Manage saved highlights',
  inventoryBack: 'Back to library',
  inventoryTitle: 'Manage highlights · {title}',
  inventoryPrivacy:
    'Indexed locations only, not reverified against the original annotation. The PDF is not opened; private notes and quotes are not shown. Delete only the selected annotation, not the book or study history.',
  inventoryRefresh: 'Refresh highlights',
  inventoryNext: 'Next 100',
  inventoryLoading: 'Loading saved locations…',
  inventoryEmpty: 'No saved highlights in this list.',
  inventoryList: 'Saved annotation locations',
  inventoryLocator: 'Page {page} · paragraph {ordinal}',
  inventoryConfirm: 'Confirm deletion of this annotation.',
  inventoryDelete: 'Delete selected annotation',
  practiceSaved: 'Saved to the existing review queue. No rating or study credit was added.',
  practiceSaveFailed: 'Could not save the exact cloze. Reopen the current passage and try again.',
  practiceRegion: 'Passage recall practice',
  practiceTitle: 'Passage recall',
  practiceClose: 'Close',
  practiceLocator:
    'Page {page}, paragraph {ordinal}. Free self-check saves nothing; eligible review clozes can be saved separately.',
  practiceVerifyFailed:
    'Could not verify this passage. Close practice and reopen the current edition.',
  practiceVerifying: 'Verifying the selected passage…',
  practiceCount: 'Card {index} of {total}',
  practiceMissing: 'Missing word',
  practiceReveal: 'Reveal answer',
  practiceFinish: 'Finish practice',
  practiceNext: 'Next card',
  practiceEmpty: 'No distinct terms in this passage. Try a different paragraph.',
  practiceNoCloze:
    'No schedulable review cloze: this exact paragraph needs at least four distinct supported numerical or proper-name spans. Free recall is still available.',
  practiceHide: 'Hide schedulable clozes',
  practiceReview: 'Review schedulable clozes',
  practiceChoose: 'Select source-checked review cloze',
  practiceOption: 'Review cloze {index}',
  practiceSourceAnswer: ' (source answer)',
  practiceConfirm: 'Save this exact cloze to my spaced-repetition queue.',
  practiceSave: 'Save to review queue'
} as const

export type ReaderPracticeMessageKey = keyof typeof en

const hi: Record<ReaderPracticeMessageKey, string> = {
  inventoryMismatch:
    'नोटों की सूची इस दस्तावेज़ से मेल नहीं खाती। फिर कोशिश करने के लिए रीफ़्रेश करें।',
  inventoryLoadFailed: 'सहेजे हुए हाइलाइट लोड नहीं हुए। फिर कोशिश करने के लिए रीफ़्रेश करें।',
  inventoryVaultWarning: 'आपका Vault नोट अपडेट नहीं हुआ।',
  inventoryDeleteFailed: 'हटाने की पुष्टि नहीं हुई। फिर कोशिश करने से पहले रीफ़्रेश करें।',
  inventoryRegion: 'सहेजे हुए हाइलाइट प्रबंधित करें',
  inventoryBack: 'पुस्तकालय में लौटें',
  inventoryTitle: 'हाइलाइट प्रबंधित करें · {title}',
  inventoryPrivacy:
    'केवल इंडेक्स किए गए स्थान हैं। मूल नोट से दोबारा सत्यापन नहीं हुआ। PDF नहीं खोला गया है। निजी नोट और उद्धरण नहीं दिखाए जाते। केवल चुना नोट हटाएँ, पुस्तक या अध्ययन इतिहास नहीं।',
  inventoryRefresh: 'हाइलाइट रीफ़्रेश करें',
  inventoryNext: 'अगले 100',
  inventoryLoading: 'सहेजे गए स्थान लोड हो रहे हैं…',
  inventoryEmpty: 'इस सूची में कोई सहेजा हाइलाइट नहीं है।',
  inventoryList: 'सहेजे गए नोट के स्थान',
  inventoryLocator: 'पृष्ठ {page} · अनुच्छेद {ordinal}',
  inventoryConfirm: 'इस नोट को हटाने की पुष्टि करें।',
  inventoryDelete: 'चुना हुआ नोट हटाएँ',
  practiceSaved: 'रिव्यू कतार में सहेजा गया। कोई रेटिंग या अध्ययन क्रेडिट नहीं जोड़ा गया।',
  practiceSaveFailed: 'सटीक क्लोज़ कार्ड सहेजा नहीं जा सका। मौजूदा अंश फिर खोलें और कोशिश करें।',
  practiceRegion: 'अंश से याद करने का अभ्यास',
  practiceTitle: 'अंश याद करें',
  practiceClose: 'बंद करें',
  practiceLocator:
    'पृष्ठ {page}, अनुच्छेद {ordinal}। खुद के अभ्यास से कुछ नहीं सहेजा जाता। रिव्यू के योग्य क्लोज़ कार्ड अलग से सहेज सकते हैं।',
  practiceVerifyFailed: 'इस अंश का सत्यापन नहीं हुआ। अभ्यास बंद करें और मौजूदा संस्करण फिर खोलें।',
  practiceVerifying: 'चुना हुआ अंश जाँच रहे हैं…',
  practiceCount: '{total} में से कार्ड {index}',
  practiceMissing: 'छूटा हुआ शब्द',
  practiceReveal: 'जवाब दिखाएँ',
  practiceFinish: 'अभ्यास पूरा करें',
  practiceNext: 'अगला कार्ड',
  practiceEmpty: 'इस अंश में अलग शब्द नहीं मिले। दूसरा अनुच्छेद आज़माएँ।',
  practiceNoCloze:
    'रिव्यू में जोड़ने लायक क्लोज़ कार्ड नहीं है: इसी सटीक अनुच्छेद में कम से कम चार अलग-अलग, स्रोत से मिले अंक या व्यक्तिवाचक नाम के अंश चाहिए। खुद याद करने का अभ्यास अभी भी उपलब्ध है।',
  practiceHide: 'रिव्यू क्लोज़ कार्ड छिपाएँ',
  practiceReview: 'रिव्यू के लिए क्लोज़ कार्ड देखें',
  practiceChoose: 'स्रोत से जाँचा गया रिव्यू क्लोज़ कार्ड चुनें',
  practiceOption: 'रिव्यू क्लोज़ कार्ड {index}',
  practiceSourceAnswer: ' (स्रोत का जवाब)',
  practiceConfirm: 'यही सटीक क्लोज़ कार्ड मेरी spaced-repetition कतार में सहेजें।',
  practiceSave: 'रिव्यू कतार में सहेजें'
}

export const READER_PRACTICE_MESSAGES: ScreenCatalogue<ReaderPracticeMessageKey> = { en, hi }

import type { ScreenCatalogue } from './types'

const en = {
  qaChanged: 'Selected paragraph changed. Reopen the correct source before sending.',
  qaVerifyFailed:
    'Could not verify this local PDF paragraph. Read it manually or reopen the updated edition.',
  qaModelChanged: 'The source or model changed while answering. Reopen this paragraph.',
  qaNoExact: 'No exact selected-source excerpt could be confirmed.',
  qaRetryPreview:
    'Source or model may have changed, or the local service is unavailable. Open a fresh preview before trying again.',
  qaRegion: 'Selected source question',
  qaHeading: 'Ask about page {page}, paragraph {ordinal}',
  qaClose: 'Close',
  qaRefresh: 'Refresh source preview',
  qaLocalText: 'Selected local text (only this paragraph)',
  qaChecking: 'Checking the indexed PDF edition…',
  qaOff:
    'Local AI is off. The passage remains available to read. Save and enable your trusted local model in Settings, then refresh this preview.',
  qaModel: 'Model {model} at {endpoint}',
  qaInput: 'Question for this paragraph',
  qaPrivacy:
    'The click sends your question and the text above to this local service only. Trust the service not to relay or retain them. No automatic retry, saved chat, score or cloud fallback. Turning local AI off blocks future requests, but an already admitted request can still be sent or finish; its answer is discarded if the setup changed.',
  qaSend: 'Send question and passage locally',
  qaWaiting: 'Waiting for the local model…',
  qaExcerpt: 'Model-selected excerpt (not a verified answer)',
  qaMatch:
    'Text match only. Check the original passage for whether this actually answers your question.',
  qaNoExtract:
    'No exact usable extract returned. Read the selected passage above; no answer is asserted.',
  annChanged: 'Selected paragraph changed. Close and reopen the correct source.',
  annLoadFailed: 'The exact source could not be loaded. Refresh or reopen the PDF.',
  annSaveFailed: 'Could not confirm the saved annotation. Refresh to check its current state.',
  annDeleteFailed: 'Could not confirm deletion. Refresh to check the current state.',
  annRegion: 'Paragraph annotation',
  annTitle: 'Indexed paragraph highlight',
  annClose: 'Close annotation',
  annPrivacy:
    'Private local note, tied to this exact PDF paragraph. The paragraph is underlined on the page.',
  annRefresh: 'Refresh annotation',
  annChecking: 'Checking exact local PDF…',
  annSaved: 'Saved indexed paragraph highlight',
  annLocator: 'Page {page}, paragraph {ordinal} · verified at preview',
  annNote: 'Private margin note',
  annConfirm: 'I confirm this exact paragraph and note.',
  annSaveChanges: 'Save note changes',
  annSave: 'Save highlight',
  annHidden: 'Source unavailable; the stored note is not shown. You may delete this annotation.',
  annDeleteConfirm: 'I want to delete this saved annotation.',
  annDelete: 'Delete annotation'
} as const

export type ReaderPrivateMessageKey = keyof typeof en

const hi: Record<ReaderPrivateMessageKey, string> = {
  qaChanged: 'चुना गया अनुच्छेद बदल गया। भेजने से पहले सही स्रोत फिर खोलें।',
  qaVerifyFailed:
    'इस स्थानीय PDF के अनुच्छेद की पुष्टि नहीं हुई। खुद पढ़ें या अपडेट किया गया संस्करण फिर खोलें।',
  qaModelChanged: 'जवाब देते समय स्रोत या मॉडल बदल गया। इस अनुच्छेद को फिर खोलें।',
  qaNoExact: 'चुने गए स्रोत का कोई हूबहू अंश जाँचा नहीं जा सका।',
  qaRetryPreview:
    'स्रोत या मॉडल बदल गया हो सकता है, या स्थानीय सेवा उपलब्ध नहीं है। फिर कोशिश करने से पहले नया प्रीव्यू खोलें।',
  qaRegion: 'चुने हुए स्रोत पर सवाल',
  qaHeading: 'पृष्ठ {page}, अनुच्छेद {ordinal} के बारे में पूछें',
  qaClose: 'बंद करें',
  qaRefresh: 'स्रोत का प्रीव्यू फिर खोलें',
  qaLocalText: 'चुना हुआ स्थानीय टेक्स्ट (केवल यह अनुच्छेद)',
  qaChecking: 'इंडेक्स किए गए PDF का संस्करण जाँच रहे हैं…',
  qaOff:
    'स्थानीय AI बंद है। अंश पढ़ने के लिए उपलब्ध है। Settings में अपना भरोसेमंद स्थानीय मॉडल सहेजकर चालू करें, फिर प्रीव्यू नया करें।',
  qaModel: 'मॉडल {model}, पता {endpoint}',
  qaInput: 'इस अनुच्छेद का सवाल',
  qaPrivacy:
    'क्लिक करने पर आपका सवाल और ऊपर का टेक्स्ट केवल इस स्थानीय सेवा को भेजा जाएगा। इस सेवा पर तभी भरोसा करें जब वह इन्हें आगे न भेजे और न सहेजे। दोबारा अपने आप कोशिश, सहेजी गई चैट, स्कोर या क्लाउड विकल्प नहीं है। स्थानीय AI बंद करने से आगे के अनुरोध रुकते हैं, लेकिन पहले से अनुमति पा चुका अनुरोध फिर भी भेजा जा सकता है या पूरा हो सकता है। सेटअप बदलने पर उसका जवाब त्याग दिया जाता है।',
  qaSend: 'सवाल और अंश स्थानीय मॉडल को भेजें',
  qaWaiting: 'स्थानीय मॉडल का इंतज़ार…',
  qaExcerpt: 'मॉडल का चुना अंश (सत्यापित जवाब नहीं)',
  qaMatch: 'केवल टेक्स्ट का मिलान हुआ है। यह आपके सवाल का जवाब है या नहीं, मूल अंश में जाँचें।',
  qaNoExtract:
    'कोई हूबहू उपयोगी अंश नहीं मिला। ऊपर चुने अंश को पढ़ें। कोई जवाब सही होने का दावा नहीं है।',
  annChanged: 'चुना गया अनुच्छेद बदल गया। बंद करें और सही स्रोत फिर खोलें।',
  annLoadFailed: 'सटीक स्रोत लोड नहीं हुआ। रीफ़्रेश करें या PDF फिर खोलें।',
  annSaveFailed:
    'सहेजे हुए नोट की पुष्टि नहीं हुई। उसकी अभी की स्थिति जाँचने के लिए रीफ़्रेश करें।',
  annDeleteFailed: 'हटाए जाने की पुष्टि नहीं हुई। अभी की स्थिति जाँचने के लिए रीफ़्रेश करें।',
  annRegion: 'अनुच्छेद का निजी नोट',
  annTitle: 'इंडेक्स किया गया अनुच्छेद हाइलाइट',
  annClose: 'नोट बंद करें',
  annPrivacy:
    'निजी स्थानीय नोट, इसी सटीक PDF अनुच्छेद से जुड़ा है। पृष्ठ पर अनुच्छेद के नीचे रेखा दिखाई जाती है।',
  annRefresh: 'नोट रीफ़्रेश करें',
  annChecking: 'सटीक स्थानीय PDF जाँच रहे हैं…',
  annSaved: 'इंडेक्स किए गए अनुच्छेद का हाइलाइट सहेजा गया',
  annLocator: 'पृष्ठ {page}, अनुच्छेद {ordinal} · प्रीव्यू में जाँचा गया',
  annNote: 'निजी मार्जिन नोट',
  annConfirm: 'मैं इस सटीक अनुच्छेद और नोट की पुष्टि करता हूँ।',
  annSaveChanges: 'नोट के बदलाव सहेजें',
  annSave: 'हाइलाइट सहेजें',
  annHidden: 'स्रोत उपलब्ध नहीं है। सहेजा हुआ नोट नहीं दिखाया जा रहा। आप इसे हटा सकते हैं।',
  annDeleteConfirm: 'मैं इस सहेजे हुए नोट को हटाना चाहता हूँ।',
  annDelete: 'नोट हटाएँ'
}

export const READER_PRIVATE_MESSAGES: ScreenCatalogue<ReaderPrivateMessageKey> = { en, hi }

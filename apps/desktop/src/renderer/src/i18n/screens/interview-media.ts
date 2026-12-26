import type { ScreenCatalogue } from './types'

const en = {
  micFallback: 'Microphone disabled, denied or unavailable. Continue typing your answer.',
  micRegion: 'Spoken answer',
  micHeading: 'Spoken answer · local preview',
  micIntro:
    'Requires owner opt-in. Up to 60 seconds. Nothing is uploaded. Changing questions, leaving or switching windows clears audio and results.',
  micConsent: 'Allow microphone for this answer',
  micAnalyse: 'Analyse locally after recording (requires offline speech model)',
  micRecord: 'Record answer',
  micStop: 'Stop recording',
  micStarting: 'Requesting microphone…',
  micRecording: 'Recording…',
  micStopping: 'Stopping…',
  micPending: 'Analysing on this device…',
  micFailed: 'No speech detected or local analysis unavailable. Check the offline model.',
  micUnavailable: 'unavailable',
  micDiscard: 'Discard recording',
  micCancel: 'Cancel recording',
  micAudio: 'Recorded answer',
  micTranscript: 'Local transcript · estimate',
  micMetrics: '{wpm} wpm · {pauses} pauses (≥0.5 s) · {fillers} fillers · Pitch variation: {pitch}',
  micFillers: 'Possible fillers: {fillers}',
  cameraPreparing: 'Preparing local camera…',
  cameraUnavailable:
    'Camera unavailable. Check local models and camera permission, or continue typing.',
  cameraView: 'Keep face and shoulders in view.',
  cameraCalibrating: 'Calibrating — sit upright and look into the lens.',
  cameraRegion: 'Camera practice',
  cameraIntro:
    'Sit upright and look into the lens to calibrate. Video stays on this device and is never saved. Stop camera to review estimates for this question.',
  cameraConsent: 'Allow camera for this question',
  cameraStop: 'Stop camera',
  cameraCalibrate: 'Calibrate camera',
  cameraEstimates: 'Camera estimates',
  cameraMetrics: 'Eye contact: {contact}% · Posture: {upright}% upright · Hand fidget: {fidget}',
  cameraWrists: 'Show wrists',
  cameraHead: 'Head pose: yaw {yaw}°, pitch {pitch}°, roll {roll}°',
  cameraDetails:
    'Estimates over visible samples. Wrist movement includes gestures. Angles are relative to calibration.',
  speechRegion: 'Interview question speech',
  speechOpen: 'Read this interview question aloud',
  speechIntro:
    'Uses only the separately configured speech route. Nothing is sent until you approve and generate this exact question. No answer, interview history or microphone audio is included.',
  speechBusy: 'Checking speech route or generating audio…',
  speechError:
    'Speech unavailable. Check the saved speech route or provider quota; no fallback was used.',
  speechNoRoute:
    'No supported configured speech route with a key is available. Configure speech separately; text practice remains available.',
  speechConsent:
    'Send only this exact question to {url} ({model}, {voice}, {format}); I authorize this request and any provider credits it uses.',
  speechGenerate: 'Generate approved question speech',
  speechAudio: 'Generated interview question speech',
  speechClose: 'Close and discard question speech',
  speechNoAutoplay:
    'No autoplay. Closing or moving on stops and discards local playback; an already approved provider request cannot be recalled.',
  speechLong: 'Question exceeds supported speech length; no text is truncated or sent.',
  speechPaused: 'Question speech paused while local privacy or recall protection is active.'
}

const hi: Record<keyof typeof en, string> = {
  micFallback: 'माइक्रोफ़ोन बंद है, अनुमति नहीं मिली या उपलब्ध नहीं है। अपना उत्तर टाइप करते रहें।',
  micRegion: 'बोलकर उत्तर',
  micHeading: 'बोलकर उत्तर · स्थानीय पूर्वावलोकन',
  micIntro:
    'मालिक की अनुमति आवश्यक है। अधिकतम 60 सेकंड। कुछ भी अपलोड नहीं होता। प्रश्न बदलने, यहाँ से जाने या विंडो बदलने पर ऑडियो और परिणाम हट जाते हैं।',
  micConsent: 'इस उत्तर के लिए माइक्रोफ़ोन की अनुमति दें',
  micAnalyse: 'रिकॉर्डिंग के बाद स्थानीय विश्लेषण करें (ऑफ़लाइन स्पीच मॉडल आवश्यक)',
  micRecord: 'उत्तर रिकॉर्ड करें',
  micStop: 'रिकॉर्डिंग रोकें',
  micStarting: 'माइक्रोफ़ोन की अनुमति माँगी जा रही है…',
  micRecording: 'रिकॉर्डिंग हो रही है…',
  micStopping: 'रिकॉर्डिंग रुक रही है…',
  micPending: 'इस डिवाइस पर विश्लेषण हो रहा है…',
  micFailed: 'आवाज़ नहीं मिली या स्थानीय विश्लेषण उपलब्ध नहीं। ऑफ़लाइन मॉडल जाँचें।',
  micUnavailable: 'उपलब्ध नहीं',
  micDiscard: 'रिकॉर्डिंग हटाएँ',
  micCancel: 'रिकॉर्डिंग रद्द करें',
  micAudio: 'रिकॉर्ड किया उत्तर',
  micTranscript: 'स्थानीय ट्रांसक्रिप्ट · अनुमान',
  micMetrics:
    '{wpm} शब्द/मिनट · {pauses} विराम (≥0.5 सेकंड) · {fillers} भराव शब्द · स्वर में बदलाव: {pitch}',
  micFillers: 'संभावित भराव शब्द: {fillers}',
  cameraPreparing: 'स्थानीय कैमरा तैयार हो रहा है…',
  cameraUnavailable:
    'कैमरा उपलब्ध नहीं। स्थानीय मॉडल और कैमरा अनुमति जाँचें या उत्तर टाइप करते रहें।',
  cameraView: 'चेहरा और कंधे कैमरे के सामने रखें।',
  cameraCalibrating: 'कैलिब्रेशन हो रहा है। सीधे बैठकर लेंस की ओर देखें।',
  cameraRegion: 'कैमरा अभ्यास',
  cameraIntro:
    'कैलिब्रेशन के लिए सीधे बैठें और लेंस की ओर देखें। वीडियो इसी डिवाइस पर रहता है और कभी सेव नहीं होता। इस प्रश्न के अनुमान देखने के लिए कैमरा रोकें।',
  cameraConsent: 'इस प्रश्न के लिए कैमरा की अनुमति दें',
  cameraStop: 'कैमरा रोकें',
  cameraCalibrate: 'कैमरा कैलिब्रेट करें',
  cameraEstimates: 'कैमरा अनुमान',
  cameraMetrics: 'नज़र संपर्क: {contact}% · मुद्रा: {upright}% सीधी · हाथों की हलचल: {fidget}',
  cameraWrists: 'कलाइयाँ दिखाएँ',
  cameraHead: 'सिर की स्थिति: yaw {yaw}°, pitch {pitch}°, roll {roll}°',
  cameraDetails:
    'दिखाई देने वाले नमूनों पर अनुमान। कलाई की गति में इशारे भी शामिल हैं। कोण कैलिब्रेशन के सापेक्ष हैं।',
  speechRegion: 'इंटरव्यू प्रश्न का ऑडियो',
  speechOpen: 'इस इंटरव्यू प्रश्न को बोलकर सुनें',
  speechIntro:
    'केवल अलग से कॉन्फ़िगर किया गया स्पीच मार्ग उपयोग होता है। जब तक आप स्वीकृति देकर यही प्रश्न तैयार नहीं करते, कुछ नहीं भेजा जाता। उत्तर, इंटरव्यू इतिहास या माइक्रोफ़ोन ऑडियो शामिल नहीं है।',
  speechBusy: 'स्पीच मार्ग की जाँच या ऑडियो बन रहा है…',
  speechError:
    'स्पीच उपलब्ध नहीं। सेव किया स्पीच मार्ग या प्रदाता कोटा जाँचें; कोई वैकल्पिक मार्ग उपयोग नहीं हुआ।',
  speechNoRoute:
    'कुंजी वाला समर्थित स्पीच मार्ग उपलब्ध नहीं है। स्पीच अलग से कॉन्फ़िगर करें; लिखित अभ्यास उपलब्ध है।',
  speechConsent:
    'केवल यही प्रश्न {url} ({model}, {voice}, {format}) को भेजें; मैं इस अनुरोध और इसमें उपयोग होने वाले प्रदाता क्रेडिट की अनुमति देता हूँ।',
  speechGenerate: 'स्वीकृत प्रश्न का ऑडियो बनाएँ',
  speechAudio: 'इंटरव्यू प्रश्न का तैयार ऑडियो',
  speechClose: 'बंद करें और प्रश्न का ऑडियो हटाएँ',
  speechNoAutoplay:
    'अपने आप नहीं चलेगा। बंद करने या आगे बढ़ने पर स्थानीय ऑडियो रुककर हट जाता है; पहले से स्वीकृत प्रदाता अनुरोध वापस नहीं लिया जा सकता।',
  speechLong: 'प्रश्न स्पीच की समर्थित लंबाई से अधिक है; कोई टेक्स्ट काटा या भेजा नहीं गया।',
  speechPaused: 'स्थानीय गोपनीयता या रिकॉल सुरक्षा सक्रिय रहने तक प्रश्न का ऑडियो रुका है।'
}

export const INTERVIEW_MEDIA_MESSAGES: ScreenCatalogue<keyof typeof en> = { en, hi }

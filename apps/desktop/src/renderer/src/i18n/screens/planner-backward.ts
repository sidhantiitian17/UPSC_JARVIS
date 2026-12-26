import type { ScreenCatalogue } from './types'

const en = {
  completionHeading: 'Conditional completion range',
  resultAria: 'Backward plan result',
  plannerAria: 'Backward exam-date planner',
  receiptDisclaimer:
    'Receipt history is not time spent on these selected topics or evidence of mastery. Zeros mean no qualifying receipt recorded, not no study. Dates are conditional arithmetic from your estimates, not a prediction, guarantee or plan commitment. Refresh when evidence or assumptions change.',
  intro:
    'Allocate your remaining minutes to active, reviewed microthemes before an exam date. The preview reserves commitments, mocks, recorded study, review time and final revision buffer. Nothing changes until you save it as your exam plan.',
  compareIntro:
    'Use the same selected workload, entered daily capacity, reservations and exam buffer. Compare the entered capacity with a lower-capacity scenario; recorded history is shown separately.',
  weekHelp:
    'Open one week to review exact day reservations and conflicts. Weeks containing unknown capacity are never counted as zero capacity.',
  noRange:
    'No conditional date range: one or both capacity scenarios are unknown or insufficient before the exam.',
  capacityHelp:
    'Blank = unknown, 0 = day off. Whole minutes, 0–960. Do not assume unknown dates have study capacity.',
  dayChanged: 'The local day changed. Compare capacity scenarios again for a current snapshot.',
  readOnlyFooter: 'This preview changes no saved plan, coverage, review count or study credit.',
  replaceQuestion: 'You already have a saved exam plan. Replace it with this one?',
  first100: 'Showing first 100 matches. Search to narrow.',
  busy: 'Reading the current local planner evidence…',
  reviewReserve: 'Review reserve per available day (minutes)',
  remainingByTheme: 'Remaining workload by selected microtheme',
  receiptHistory: 'Recorded source-checked receipt history',
  compareHeading: 'Compare conditional completion capacity',
  suggest: 'Suggest minutes from my reading speed',
  weekdayCapacity: 'Owner capacity by weekday (minutes)',
  overridesHeading: 'Optional one-day capacity overrides',
  selectMicrothemes: 'Select active reviewed microthemes',
  reducedField: 'Reduced capacity (% of entered)',
  deadline: 'Exam deadline date (excluded)',
  preview: 'Preview backward study plan',
  finalBuffer: 'Final revision buffer days',
  compare: 'Compare capacity scenarios',
  findMicrotheme: 'Find eligible microtheme',
  historyDays: 'Completed history days',
  addOverride: 'Add capacity override',
  removeSaved: 'Remove my exam plan',
  save: 'Save this exam plan',
  replace: 'Replace saved plan',
  weeklyAllocation: 'Weekly allocation',
  openSaved: 'Open my exam plan',
  studyStart: 'Study start date',
  keep: 'Keep the old one',
  readOnly: 'Read-only plan preview',
  requested: 'Requested',
  allocated: 'Allocated',
  unallocated: 'Unallocated workload',
  enteredCapacity: 'Entered capacity',
  reducedCapacity: 'Reduced capacity',
  noAverage: 'No descriptive daily average: insufficient or unreadable evidence.',
  notEnough: 'Not enough known study capacity to allocate all requested minutes.',
  uncertainAllocation:
    'All entered minutes allocated, but unknown or overbooked dates require review.',
  allAllocated: 'All entered minutes allocated within the supplied known capacity.',
  close: 'Close backward planner',
  open: 'Plan backward from exam date',
  reloadEligible: 'Reload eligible microthemes',
  loadEligible: 'Load eligible microthemes',
  savedNeedsRevision: ' Some topics changed in the syllabus, so revise it.',
  savedEnded: ' Its exam date has passed.',
  unknown: 'Unknown',
  ownerWorkload: 'Owner estimated remaining workload',
  workloadSnapshot: 'Selected workload only: {minutes} owner-estimated minutes. Snapshot {day}.',
  dateRange: 'Estimated workload fits the entered capacity scenarios between {from} and {to}.',
  netMinutes: '{known} known net minutes; {shortfall} min not covered by known capacity.',
  scenarioDays: '{unknown} unknown learning days; {overbooked} overbooked days.',
  earliestFit: 'Conditional earliest fit: {day}.',
  receiptDays:
    '{from} to {to}: {known} readable days, {unknown} unknown, {zero} with no qualifying receipt, {nonzero} with recorded receipts.',
  receiptSeconds: '{seconds} recorded receipt seconds.',
  mean: 'Descriptive mean: {seconds} recorded seconds per calendar day.',
  dayCounts: '{unknown} unknown days · {overbooked} overbooked days.',
  examDisclaimer:
    'Exam day {day} excluded. Final revision buffer reserves time, not new topic allocation. Feasibility is arithmetic for owner estimates, not proof of completion, future review demand or exam results.',
  targetAllocation: '{title}: {allocated}/{requested} min allocated · {shortfall} min unallocated',
  weekSummary:
    'Week of {day} · {allocated}m allocated · {unknown} unknown · {overbooked} overbooked · {revision} revision days',
  dayCapacity:
    'Capacity {capacity} · Allocated {allocated}m · Unused study {unused} · Overbooked {overbooked}',
  reservation:
    'Mock {mock} · Existing commitment {commitment} · Recorded time {elapsed} · Review {review} · Revision {revision} · Study available {available}',
  ontologyChanged:
    'The active local ontology changed or is unavailable. Reload eligible microthemes and select your workload again.',
  previewFailed:
    'Could not verify this preview. Check owner dates, capacities and workload, then try again.',
  saved: 'Exam plan saved. Your daily plan now starts with its topics for the day.',
  withdrawn: 'Exam plan removed. Daily plans you already committed stay as they are.',
  noSaved: 'No exam plan is saved yet. Preview one below, then save it.',
  serviceFailed: 'The local service did not answer as expected. Try again.',
  saveChanged: 'This preview or your saved plan changed. Preview again, then save.',
  withdrawChanged: 'Your saved plan changed. Open it again before removing it.',
  openChanged: 'Your saved plan or the syllabus list could not be read. Reload and try again.',
  estimateChanged: 'The syllabus list changed. Reload eligible microthemes and try again.',
  loaded: 'Saved plan loaded. Update the minutes still left, preview, then save.',
  loadedDropped:
    'Saved plan loaded. Update the minutes still left, preview, then save. {dropped} changed topics were left out; select them again.',
  thinEvidence:
    'Not enough reading evidence yet: {sessions} source-checked sessions over {pages} pages. It needs 3 sessions and 10 pages.',
  filled:
    '{filled} of {total} topics filled at your measured {speed} min per page. Topics you filled in, or without pages left to a target, were not changed.',
  savedSummary: 'Saved exam plan up to {day}: {minutes} min on {count} topics.',
  today: 'Today: {topics}.',
  noneToday: 'no minutes set for today; work is placed as close to the exam as your hours allow',
  weekdayMinutes: '{day} minutes',
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
  overrideDate: 'Override date {index}',
  overrideMinutes: 'Override minutes {index}',
  removeOverride: 'Remove override {index}',
  rosterCount:
    '{count} locally reviewed active microthemes. Select up to 64. Minutes stay blank until you enter them or ask for a suggestion.',
  priority: 'Priority {index}: {title}',
  remaining: 'Remaining minutes for {title}',
  move: 'Move {title} earlier',
  removeTarget: 'Remove {title}'
} as const

export type BackwardPlannerKey = keyof typeof en

const hi: Record<BackwardPlannerKey, string> = {
  completionHeading: 'सशर्त पूर्णता अवधि',
  resultAria: 'पीछे से बनाई योजना का परिणाम',
  plannerAria: 'परीक्षा तिथि से पीछे की योजना',
  receiptDisclaimer:
    'रसीद इतिहास इन चुने हुए विषयों पर बिताया समय या महारत का प्रमाण नहीं है। शून्य का अर्थ कोई योग्य रसीद दर्ज नहीं हुई, अध्ययन नहीं हुआ ऐसा नहीं। तिथियाँ आपके अनुमान की सशर्त गणना हैं, भविष्यवाणी, गारंटी या योजना की प्रतिबद्धता नहीं। प्रमाण या मान्यता बदलने पर फिर जाँचें।',
  intro:
    'परीक्षा से पहले शेष मिनट सक्रिय, समीक्षित सूक्ष्मविषयों को आवंटित करें। पूर्वावलोकन में प्रतिबद्धताएँ, मॉक, दर्ज अध्ययन, रिव्यू समय और अंतिम रिवीज़न बफ़र सुरक्षित रहते हैं। परीक्षा योजना के रूप में सहेजने तक कुछ नहीं बदलता।',
  compareIntro:
    'वही चुना कार्यभार, दर्ज दैनिक क्षमता, आरक्षण और परीक्षा बफ़र उपयोग करें। दर्ज क्षमता की कम क्षमता वाले परिदृश्य से तुलना करें; दर्ज इतिहास अलग दिखाया गया है।',
  weekHelp:
    'सटीक दिनवार आरक्षण और टकराव देखने के लिए एक सप्ताह खोलें। अज्ञात क्षमता वाले सप्ताह शून्य क्षमता नहीं माने जाते।',
  noRange:
    'सशर्त तिथि अवधि नहीं: एक या दोनों क्षमता परिदृश्य परीक्षा से पहले अज्ञात या अपर्याप्त हैं।',
  capacityHelp:
    'खाली = अज्ञात, 0 = अवकाश। पूर्ण मिनट, 0–960। अज्ञात तिथियों में अध्ययन क्षमता न मानें।',
  dayChanged: 'स्थानीय दिन बदल गया। वर्तमान स्नैपशॉट के लिए क्षमता परिदृश्यों की फिर तुलना करें।',
  readOnlyFooter: 'यह पूर्वावलोकन सहेजी योजना, कवरेज, रिव्यू संख्या या अध्ययन क्रेडिट नहीं बदलता।',
  replaceQuestion: 'आपकी परीक्षा योजना पहले से सहेजी है। इसे नई योजना से बदलें?',
  first100: 'पहले 100 मेल दिख रहे हैं। खोज सीमित करें।',
  busy: 'वर्तमान स्थानीय योजना प्रमाण पढ़े जा रहे हैं…',
  reviewReserve: 'हर उपलब्ध दिन का रिव्यू आरक्षण (minutes)',
  remainingByTheme: 'चुने हुए सूक्ष्मविषय के अनुसार शेष कार्यभार',
  receiptHistory: 'दर्ज स्रोत-सत्यापित रसीद इतिहास',
  compareHeading: 'सशर्त पूर्णता क्षमता की तुलना करें',
  suggest: 'मेरी पठन गति से मिनट सुझाएँ',
  weekdayCapacity: 'सप्ताह के दिन के अनुसार आपकी क्षमता (minutes)',
  overridesHeading: 'वैकल्पिक एक-दिन क्षमता ओवरराइड',
  selectMicrothemes: 'सक्रिय समीक्षित सूक्ष्मविषय चुनें',
  reducedField: 'घटी हुई क्षमता (दर्ज क्षमता का %)',
  deadline: 'परीक्षा की अंतिम तिथि (शामिल नहीं)',
  preview: 'पीछे से अध्ययन योजना का पूर्वावलोकन',
  finalBuffer: 'अंतिम रिवीज़न बफ़र दिवस',
  compare: 'क्षमता परिदृश्यों की तुलना करें',
  findMicrotheme: 'योग्य सूक्ष्मविषय खोजें',
  historyDays: 'पूर्ण इतिहास दिवस',
  addOverride: 'क्षमता ओवरराइड जोड़ें',
  removeSaved: 'मेरी परीक्षा योजना हटाएँ',
  save: 'यह परीक्षा योजना सहेजें',
  replace: 'सहेजी गई योजना बदलें',
  weeklyAllocation: 'साप्ताहिक आवंटन',
  openSaved: 'मेरी परीक्षा योजना खोलें',
  studyStart: 'अध्ययन आरंभ तिथि',
  keep: 'पुरानी योजना रखें',
  readOnly: 'केवल-पठन योजना पूर्वावलोकन',
  requested: 'अनुरोधित',
  allocated: 'आवंटित',
  unallocated: 'अनावंटित कार्यभार',
  enteredCapacity: 'दर्ज क्षमता',
  reducedCapacity: 'घटी हुई क्षमता',
  noAverage: 'वर्णनात्मक दैनिक औसत नहीं: अपर्याप्त या अपठनीय प्रमाण।',
  notEnough: 'सभी अनुरोधित मिनट आवंटित करने के लिए ज्ञात अध्ययन क्षमता पर्याप्त नहीं है।',
  uncertainAllocation:
    'दर्ज सभी मिनट आवंटित हैं, पर अज्ञात या क्षमता से अधिक आवंटित तिथियों की समीक्षा करें।',
  allAllocated: 'दर्ज सभी मिनट उपलब्ध ज्ञात क्षमता के भीतर आवंटित हैं।',
  close: 'पीछे की योजना बंद करें',
  open: 'परीक्षा तिथि से पीछे की योजना बनाएँ',
  reloadEligible: 'योग्य सूक्ष्मविषय फिर लोड करें',
  loadEligible: 'योग्य सूक्ष्मविषय लोड करें',
  savedNeedsRevision: ' पाठ्यक्रम में कुछ विषय बदल गए, योजना संशोधित करें।',
  savedEnded: ' इसकी परीक्षा तिथि बीत चुकी है।',
  unknown: 'अज्ञात',
  ownerWorkload: 'आपके अनुमान का शेष कार्यभार',
  workloadSnapshot: 'केवल चुना गया कार्यभार: आपके अनुमान के {minutes} मिनट। स्नैपशॉट {day}।',
  dateRange: 'दर्ज क्षमता परिदृश्यों में अनुमानित कार्यभार {from} और {to} के बीच पूरा हो सकता है।',
  netMinutes: '{known} ज्ञात शुद्ध मिनट; {shortfall} min ज्ञात क्षमता से पूरे नहीं होंगे।',
  scenarioDays: '{unknown} अज्ञात अध्ययन दिवस; {overbooked} क्षमता से अधिक आवंटित दिन।',
  earliestFit: 'सशर्त सबसे पहली संभव तिथि: {day}।',
  receiptDays:
    '{from} से {to}: {known} पठनीय दिन, {unknown} अज्ञात, {zero} बिना योग्य रसीद के, {nonzero} दर्ज रसीद वाले।',
  receiptSeconds: '{seconds} सेकंड की दर्ज रसीद।',
  mean: 'वर्णनात्मक औसत: प्रति कैलेंडर दिन {seconds} दर्ज सेकंड।',
  dayCounts: '{unknown} अज्ञात दिन · {overbooked} क्षमता से अधिक आवंटित दिन।',
  examDisclaimer:
    'परीक्षा दिवस {day} शामिल नहीं। अंतिम रिवीज़न बफ़र समय सुरक्षित रखता है, नए विषय आवंटित नहीं करता। व्यवहार्यता आपके अनुमान की गणना है, पूर्णता, भावी रिव्यू आवश्यकता या परीक्षा परिणाम का प्रमाण नहीं।',
  targetAllocation: '{title}: {allocated}/{requested} min आवंटित · {shortfall} min अनावंटित',
  weekSummary:
    'सप्ताह {day} · {allocated}m आवंटित · {unknown} अज्ञात · {overbooked} अधिक आवंटित · {revision} रिवीज़न दिवस',
  dayCapacity:
    'क्षमता {capacity} · आवंटित {allocated}m · अप्रयुक्त अध्ययन {unused} · अधिक आवंटित {overbooked}',
  reservation:
    'मॉक {mock} · मौजूदा प्रतिबद्धता {commitment} · दर्ज समय {elapsed} · रिव्यू {review} · रिवीज़न {revision} · अध्ययन उपलब्ध {available}',
  ontologyChanged:
    'सक्रिय स्थानीय विषय-संरचना बदल गई या उपलब्ध नहीं है। योग्य सूक्ष्मविषय फिर लोड करके कार्यभार चुनें।',
  previewFailed:
    'इस पूर्वावलोकन की पुष्टि नहीं हो सकी। अपनी तिथियाँ, क्षमता और कार्यभार जाँचकर फिर कोशिश करें।',
  saved: 'परीक्षा योजना सहेज दी गई। आपकी दैनिक योजना अब उसी दिन के विषयों से शुरू होती है।',
  withdrawn: 'परीक्षा योजना हटा दी गई। पहले से प्रतिबद्ध दैनिक योजनाएँ वैसी ही रहेंगी।',
  noSaved: 'अभी परीक्षा योजना सहेजी नहीं गई है। नीचे पूर्वावलोकन करके सहेजें।',
  serviceFailed: 'स्थानीय सेवा ने अपेक्षित उत्तर नहीं दिया। फिर कोशिश करें।',
  saveChanged: 'पूर्वावलोकन या सहेजी योजना बदल गई है। फिर पूर्वावलोकन करके सहेजें।',
  withdrawChanged: 'सहेजी योजना बदल गई है। हटाने से पहले फिर खोलें।',
  openChanged: 'सहेजी योजना या पाठ्यक्रम सूची पढ़ी नहीं जा सकी। फिर लोड करके कोशिश करें।',
  estimateChanged: 'पाठ्यक्रम सूची बदल गई। योग्य सूक्ष्मविषय फिर लोड करके कोशिश करें।',
  loaded: 'सहेजी योजना खुल गई। शेष मिनट अपडेट करें, पूर्वावलोकन करें, फिर सहेजें।',
  loadedDropped:
    'सहेजी योजना खुल गई। शेष मिनट अपडेट करें, पूर्वावलोकन करें, फिर सहेजें। {dropped} बदले हुए विषय छोड़ दिए गए; उन्हें फिर चुनें।',
  thinEvidence:
    'अभी पर्याप्त पठन प्रमाण नहीं: {sessions} स्रोत-सत्यापित सत्र, {pages} पृष्ठ। 3 सत्र और 10 पृष्ठ चाहिए।',
  filled:
    '{total} में से {filled} विषय आपकी मापी गई {speed} min प्रति पृष्ठ गति से भरे गए। आपके भरे हुए या लक्ष्य तक शेष पृष्ठ रहित विषय नहीं बदले गए।',
  savedSummary: '{day} तक सहेजी परीक्षा योजना: {count} विषयों पर {minutes} min।',
  today: 'आज: {topics}।',
  noneToday:
    'आज के लिए मिनट तय नहीं; आपके उपलब्ध समय के अनुसार कार्य परीक्षा के जितना निकट संभव है रखा जाता है',
  weekdayMinutes: '{day} मिनट',
  monday: 'सोमवार',
  tuesday: 'मंगलवार',
  wednesday: 'बुधवार',
  thursday: 'गुरुवार',
  friday: 'शुक्रवार',
  saturday: 'शनिवार',
  sunday: 'रविवार',
  overrideDate: 'ओवरराइड तिथि {index}',
  overrideMinutes: 'ओवरराइड मिनट {index}',
  removeOverride: 'ओवरराइड {index} हटाएँ',
  rosterCount:
    'स्थानीय रूप से समीक्षित {count} सक्रिय सूक्ष्मविषय। अधिकतम 64 चुनें। आपके दर्ज करने या सुझाव माँगने तक मिनट खाली रहते हैं।',
  priority: 'प्राथमिकता {index}: {title}',
  remaining: '{title} के लिए शेष मिनट',
  move: '{title} पहले ले जाएँ',
  removeTarget: '{title} हटाएँ'
}

export const BACKWARD_PLANNER_MESSAGES: ScreenCatalogue<BackwardPlannerKey> = { en, hi }

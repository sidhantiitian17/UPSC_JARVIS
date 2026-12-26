import type { ScreenCatalogue } from './types'

const en = {
  heading: 'Privacy: what is stored',
  errorUncertain:
    'Could not confirm the deletion outcome. Refresh the stored-data summary before trying again.',
  errorLoad: 'Could not load the privacy summary. Is the local service running?',
  uncertainNotice:
    'Deletion response was not confirmed. The stored-data summary has been refreshed; check the current counts.',
  retrySummary: 'Retry summary',
  storedDataAria: 'Stored data',
  itemMeta: '{count} items · {where} {retention}',
  deleteButton: 'Delete',
  deleteAria: 'Delete {title}',
  eraseDialog: 'Delete {title}?',
  eraseQuestion: 'Delete {title}? {count} items will be removed.',
  eraseConfirm: 'Delete permanently',
  eraseKeep: 'Keep my data',
  eraseBusy: 'Deleting selected data…',
  dataFolder: 'Data folder',
  inMemoryOnly: 'in memory only',
  vaultFolder: 'Vault folder',
  libraryFolder: 'Library folder',
  notSet: 'not set',
  localLectureHeading: 'Local lecture list',
  localLectureBody:
    'Saved in this desktop profile only. A full copy includes it; the smaller study backup does not. Clear it separately from study history.',
  lectureStorageUnavailable: 'Local lecture storage is unavailable.',
  lectureListEmpty: 'No saved local lecture list.',
  lectureListSaved: 'A local lecture list is saved.',
  clearLectureList: 'Clear local lecture list',
  lectureDeleteTitle: 'local lecture list',
  lectureDeleteWarning:
    'This removes the entire saved lecture list from this desktop profile only. Other study data and backups are unchanged, and a list kept with another study database stays with it.'
} as const

export type PrivacyMessageKey = keyof typeof en

const hi: Record<PrivacyMessageKey, string> = {
  heading: 'गोपनीयता: क्या सहेजा जाता है',
  errorUncertain:
    'हटाने के परिणाम की पुष्टि नहीं हो सकी। फिर से प्रयास करने से पहले सहेजे गए डेटा का सारांश ताज़ा करें।',
  errorLoad: 'गोपनीयता सारांश लोड नहीं हो सका। क्या स्थानीय सेवा चल रही है?',
  uncertainNotice:
    'हटाने के उत्तर की पुष्टि नहीं हुई थी। सहेजे गए डेटा का सारांश ताज़ा कर दिया गया है; वर्तमान संख्या जाँच लें।',
  retrySummary: 'सारांश फिर से लोड करें',
  storedDataAria: 'सहेजा गया डेटा',
  itemMeta: '{count} आइटम · {where} {retention}',
  deleteButton: 'हटाएँ',
  deleteAria: '{title} हटाएँ',
  eraseDialog: '{title} हटाएँ?',
  eraseQuestion: '{title} हटाएँ? {count} आइटम हट जाएँगे।',
  eraseConfirm: 'स्थायी रूप से हटाएँ',
  eraseKeep: 'मेरा डेटा रखें',
  eraseBusy: 'चुना डेटा हटाया जा रहा है…',
  dataFolder: 'डेटा फ़ोल्डर',
  inMemoryOnly: 'केवल मेमोरी में',
  vaultFolder: 'वॉल्ट फ़ोल्डर',
  libraryFolder: 'पुस्तकालय फ़ोल्डर',
  notSet: 'सेट नहीं',
  localLectureHeading: 'स्थानीय लेक्चर सूची',
  localLectureBody:
    'यह केवल इस डेस्कटॉप प्रोफ़ाइल में सहेजी जाती है। पूर्ण कॉपी में यह शामिल होती है; छोटे अध्ययन बैकअप में नहीं। इसे अध्ययन इतिहास से अलग हटाएँ।',
  lectureStorageUnavailable: 'स्थानीय लेक्चर स्टोरेज उपलब्ध नहीं है।',
  lectureListEmpty: 'कोई स्थानीय लेक्चर सूची सहेजी नहीं है।',
  lectureListSaved: 'एक स्थानीय लेक्चर सूची सहेजी हुई है।',
  clearLectureList: 'स्थानीय लेक्चर सूची हटाएँ',
  lectureDeleteTitle: 'स्थानीय लेक्चर सूची',
  lectureDeleteWarning:
    'यह केवल इस डेस्कटॉप प्रोफ़ाइल से पूरी सहेजी गई लेक्चर सूची हटा देता है। अन्य अध्ययन डेटा और बैकअप अपरिवर्तित रहते हैं, और दूसरे अध्ययन डेटाबेस के साथ सहेजी सूची उसी के साथ रहती है।'
}

export const PRIVACY_MESSAGES: ScreenCatalogue<PrivacyMessageKey> = { en, hi }

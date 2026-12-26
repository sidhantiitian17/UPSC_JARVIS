import type { ScreenCatalogue } from './types'

const en = {
  backupHeading: 'Private study backup',
  backupExplanation:
    'The unencrypted ZIP contains answers and excerpts, study history and document paths. Original PDF files, vault files and stored credential files are not copied; temporary AI records, local-model/Focus Guard consent, coach and speech router settings, and the local lecture list are excluded. Sensitive material pasted into your study records remains in the ZIP.',
  privateFolder: 'Choose a private local folder, not a synced or shared location.',
  backupExport: 'Export private study backup',
  backupWaiting: 'Waiting for your choice or saving the backup…',
  backupCancelled: 'Backup cancelled.',
  backupSaved: 'Backup saved',
  backupExists: 'Choose a new ZIP filename. Backups never overwrite an existing file.',
  backupInvalid: 'Choose an ordinary absolute ZIP path in a private local folder.',
  backupBusy: 'A backup is already in progress.',
  backupUnavailable:
    'The local backup service is unavailable. Check the chosen location before retrying.',
  backupError: 'Could not confirm the backup. Check the chosen location before retrying.',
  restoreHeading: 'Restore a private study backup',
  restoreExplanation:
    'Select your own backup or full copy ZIP, choose a new database path in a private local folder, and review its declared metadata in a native confirmation. Your active profile is not replaced; you can choose to use the new database afterwards. PDFs and notes of a full copy go into a new folder beside it. The restored file is unencrypted and still contains private study records.',
  restoreAction: 'Restore to a new database',
  restoreWaiting: 'Waiting for your choices or validating the backup…',
  restoreCancelled: 'Restore cancelled.',
  restoreSaved: 'New database restored',
  restoreUnchanged: 'Your active profile remains unchanged.',
  restoreUse: 'Use this database and restart',
  restoreExists: 'Choose a new database filename without an existing file or SQLite sidecars.',
  restoreInvalid:
    'The selected backup may be invalid or changed, or the destination is not permitted. Choose the backup again and a new path outside your active profile.',
  restoreBusy: 'A native backup or restore is already in progress.',
  restoreUnavailable:
    'The local restore service is unavailable. Check the selected location before retrying.',
  restoreError:
    'Could not confirm the restored database. Check the selected location before retrying.',
  switchRestart: 'JARVIS is restarting with the other database…',
  switchCancelled: 'Not switched. The same database stays in use.',
  switchBusy: 'Another backup, restore or switch is still open.',
  switchUnavailable: 'The local service is not ready. Try again in a moment.',
  switchRefused: 'Not switched. {reason}',
  switchChoose: 'Choose a database that JARVIS restored.',
  tryAgain: 'Try again.',
  copyHeading: 'Full copy with PDFs and vault notes',
  copyExplanation:
    'One larger unencrypted ZIP: the study backup above, your library PDFs, the Markdown notes of your vault and your lecture list. Images and other vault files are not copied. Keep it in a private local folder.',
  copyPreview: 'Show the size first',
  copyChoices: 'What to copy',
  copyDbSize: 'Study database: {size} · Lecture list: {lectures}',
  copyPdfs: 'PDFs: {count}, {size}',
  copyMissing: '{count} library PDFs are not at their saved place and will be left out.',
  copyNotes: 'Vault notes: {count}, {size}',
  copyVaultMissing: 'No vault folder is set, or it cannot be found.',
  copySkipped:
    '{count} notes are links, too large, or have names Windows cannot store, and will be left out.',
  copySize: 'Up to {total} in total',
  copySave: 'Save full copy',
  copyReading: 'Reading file sizes…',
  copyWaiting: 'Waiting for your choice…',
  copyCancelled: 'Full copy cancelled.',
  copySaved: 'Full copy saved',
  copyCount: '{pdfs} PDFs and {notes} notes copied.',
  copyWithOmissions:
    '{pdfs} PDFs and {notes} notes copied; {count} left out because they are missing, changed or cannot be stored.',
  copyExists: 'Choose a new ZIP filename. A copy never overwrites an existing file.',
  copyInvalid: 'Choose an ordinary ZIP path in a private local folder.',
  copyUnavailable: 'The local backup service is not ready. Try again in a moment.',
  copyError: 'Could not confirm the copy. Check the chosen location before you try again.',
  copying: 'Copying files: {done} of {total}…',
  databaseHeading: 'Study database in use',
  databaseNoticeFailed:
    'The database you switched to did not start, so JARVIS opened the one you used before. Nothing was removed.',
  databaseNoticeUnreadable:
    'JARVIS could not read which database was in use, so it opened the original one. Your other databases are listed below.',
  databaseNoticeMissing:
    'The database that was in use is not in its folder any more, so JARVIS opened another one.',
  databaseExplanation:
    'You can use a restored database and switch back later. Each one stays in its own folder with its own study history. Deleting stored data above changes only the one in use. JARVIS never deletes a database; you can remove one you do not need from its folder.',
  databaseList: 'Study databases',
  databaseOriginal: 'Original database',
  databaseRestored: 'Restored database',
  databaseInUse: ' (in use)',
  databasePrevious: ' (used before)',
  databaseSize: '{size} · last changed {date}',
  databaseUseAria: 'Use the database last changed {date}',
  databaseBack: 'Switch back',
  databaseUse: 'Use this one',
  databaseChoose: 'Choose a restored database',
  databaseWaiting: 'Waiting for your choice or checking the database…'
} as const
export type PrivacyBackupKey = keyof typeof en
const hi: Record<PrivacyBackupKey, string> = {
  backupHeading: 'निजी अध्ययन बैकअप',
  backupExplanation:
    'बिना एन्क्रिप्शन की ZIP में उत्तर, उद्धरण, अध्ययन इतिहास और दस्तावेज़ों के पते हैं। मूल PDF, vault फ़ाइलें और सहेजी गई गोपनीय पहचान फ़ाइलें कॉपी नहीं होतीं; अस्थायी AI रिकॉर्ड, स्थानीय मॉडल और Focus Guard की अनुमति, कोच और आवाज़ वाले router की सेटिंग तथा स्थानीय लेक्चर सूची भी शामिल नहीं हैं। अध्ययन रिकॉर्ड में चिपकाई गई संवेदनशील सामग्री ZIP में रहती है।',
  privateFolder: 'निजी स्थानीय फ़ोल्डर चुनें, सिंक या साझा स्थान नहीं।',
  backupExport: 'निजी अध्ययन बैकअप निर्यात करें',
  backupWaiting: 'आपकी पसंद का इंतज़ार है या बैकअप सहेजा जा रहा है…',
  backupCancelled: 'बैकअप रद्द हुआ।',
  backupSaved: 'बैकअप सहेजा गया',
  backupExists: 'नया ZIP फ़ाइलनाम चुनें। बैकअप कभी मौजूदा फ़ाइल के ऊपर नहीं लिखता।',
  backupInvalid: 'निजी स्थानीय फ़ोल्डर में सामान्य पूरा ZIP पता चुनें।',
  backupBusy: 'एक बैकअप पहले से चल रहा है।',
  backupUnavailable: 'स्थानीय बैकअप सेवा उपलब्ध नहीं है। फिर कोशिश से पहले चुना स्थान जाँचें।',
  backupError: 'बैकअप की पुष्टि नहीं हो सकी। फिर कोशिश से पहले चुना स्थान जाँचें।',
  restoreHeading: 'निजी अध्ययन बैकअप वापस लाएँ',
  restoreExplanation:
    'अपना बैकअप या पूरी कॉपी की ZIP चुनें, निजी स्थानीय फ़ोल्डर में नया डेटाबेस पता चुनें और सिस्टम की पुष्टि में घोषित मेटाडेटा जाँचें। सक्रिय प्रोफ़ाइल नहीं बदलेगी; बाद में नया डेटाबेस इस्तेमाल करने का विकल्प है। पूरी कॉपी के PDF और notes उसके साथ नए फ़ोल्डर में जाते हैं। वापस आई फ़ाइल बिना एन्क्रिप्शन की है और उसमें निजी अध्ययन रिकॉर्ड हैं।',
  restoreAction: 'नए डेटाबेस में वापस लाएँ',
  restoreWaiting: 'आपकी पसंद का इंतज़ार है या बैकअप जाँचा जा रहा है…',
  restoreCancelled: 'वापस लाना रद्द हुआ।',
  restoreSaved: 'नया डेटाबेस वापस आ गया',
  restoreUnchanged: 'आपकी सक्रिय प्रोफ़ाइल नहीं बदली।',
  restoreUse: 'यह डेटाबेस इस्तेमाल करें और फिर शुरू करें',
  restoreExists:
    'ऐसा नया डेटाबेस फ़ाइलनाम चुनें जहाँ मौजूदा फ़ाइल या SQLite की सहायक फ़ाइलें न हों।',
  restoreInvalid:
    'चुना बैकअप गलत या बदला हुआ हो सकता है, या गंतव्य की अनुमति नहीं है। फिर बैकअप और सक्रिय प्रोफ़ाइल से बाहर नया पता चुनें।',
  restoreBusy: 'सिस्टम का बैकअप या वापसी का काम पहले से चल रहा है।',
  restoreUnavailable: 'स्थानीय वापसी सेवा उपलब्ध नहीं है। दोबारा कोशिश से पहले चुना स्थान जाँचें।',
  restoreError: 'वापस आए डेटाबेस की पुष्टि नहीं हो सकी। फिर कोशिश से पहले चुना स्थान जाँचें।',
  switchRestart: 'JARVIS दूसरे डेटाबेस के साथ फिर शुरू हो रहा है…',
  switchCancelled: 'डेटाबेस नहीं बदला। वही डेटाबेस इस्तेमाल में है।',
  switchBusy: 'दूसरा बैकअप, वापसी या डेटाबेस बदलाव अभी खुला है।',
  switchUnavailable: 'स्थानीय सेवा तैयार नहीं है। थोड़ी देर में फिर कोशिश करें।',
  switchRefused: 'डेटाबेस नहीं बदला। {reason}',
  switchChoose: 'JARVIS से वापस लाया गया डेटाबेस चुनें।',
  tryAgain: 'फिर कोशिश करें।',
  copyHeading: 'PDFs और vault notes सहित पूरी कॉपी',
  copyExplanation:
    'बिना एन्क्रिप्शन की एक बड़ी ZIP: ऊपर का अध्ययन बैकअप, आपकी लाइब्रेरी PDFs, vault के Markdown notes और लेक्चर सूची। चित्र और अन्य vault फ़ाइलें कॉपी नहीं होतीं। इसे निजी स्थानीय फ़ोल्डर में रखें।',
  copyPreview: 'पहले आकार देखें',
  copyChoices: 'क्या कॉपी करें',
  copyDbSize: 'अध्ययन डेटाबेस: {size} · लेक्चर सूची: {lectures}',
  copyPdfs: 'PDFs: {count}, {size}',
  copyMissing: 'लाइब्रेरी की {count} PDFs सहेजे स्थान पर नहीं हैं और छोड़ दी जाएँगी।',
  copyNotes: 'Vault notes: {count}, {size}',
  copyVaultMissing: 'Vault फ़ोल्डर चुना नहीं गया या नहीं मिला।',
  copySkipped:
    '{count} notes लिंक हैं, बहुत बड़े हैं या उनके नाम Windows में नहीं रखे जा सकते; उन्हें छोड़ दिया जाएगा।',
  copySize: 'कुल अधिकतम {total}',
  copySave: 'पूरी कॉपी सहेजें',
  copyReading: 'फ़ाइलों का आकार पढ़ा जा रहा है…',
  copyWaiting: 'आपकी पसंद का इंतज़ार है…',
  copyCancelled: 'पूरी कॉपी रद्द हुई।',
  copySaved: 'पूरी कॉपी सहेजी गई',
  copyCount: '{pdfs} PDFs और {notes} notes कॉपी हुए।',
  copyWithOmissions:
    '{pdfs} PDFs और {notes} notes कॉपी हुए; {count} नहीं मिले, बदले हुए थे या सहेजे नहीं जा सके, इसलिए छोड़ दिए।',
  copyExists: 'नया ZIP फ़ाइलनाम चुनें। कॉपी कभी मौजूदा फ़ाइल के ऊपर नहीं लिखती।',
  copyInvalid: 'निजी स्थानीय फ़ोल्डर में सामान्य ZIP पता चुनें।',
  copyUnavailable: 'स्थानीय बैकअप सेवा तैयार नहीं है। थोड़ी देर में फिर कोशिश करें।',
  copyError: 'कॉपी की पुष्टि नहीं हो सकी। फिर कोशिश से पहले चुना स्थान जाँचें।',
  copying: 'फ़ाइलें कॉपी हो रही हैं: {total} में से {done}…',
  databaseHeading: 'इस्तेमाल हो रहा अध्ययन डेटाबेस',
  databaseNoticeFailed:
    'जिस डेटाबेस पर बदलाव किया था, वह शुरू नहीं हुआ, इसलिए JARVIS ने पहले वाला डेटाबेस खोला। कुछ नहीं हटाया गया।',
  databaseNoticeUnreadable:
    'JARVIS यह नहीं पढ़ सका कि कौन सा डेटाबेस इस्तेमाल में था, इसलिए मूल डेटाबेस खोला। बाकी डेटाबेस नीचे हैं।',
  databaseNoticeMissing:
    'इस्तेमाल वाला डेटाबेस अब अपने फ़ोल्डर में नहीं है, इसलिए JARVIS ने दूसरा खोला।',
  databaseExplanation:
    'वापस लाया डेटाबेस इस्तेमाल कर सकते हैं और बाद में पुराने पर लौट सकते हैं। हर डेटाबेस अपने अध्ययन इतिहास सहित अलग फ़ोल्डर में रहता है। ऊपर से सहेजा डेटा हटाने पर केवल इस्तेमाल वाला डेटाबेस बदलता है। JARVIS कभी डेटाबेस नहीं हटाता; गैरज़रूरी डेटाबेस आप उसके फ़ोल्डर से हटा सकते हैं।',
  databaseList: 'अध्ययन डेटाबेस',
  databaseOriginal: 'मूल डेटाबेस',
  databaseRestored: 'वापस लाया डेटाबेस',
  databaseInUse: ' (इस्तेमाल में)',
  databasePrevious: ' (पहले इस्तेमाल हुआ)',
  databaseSize: '{size} · पिछला बदलाव {date}',
  databaseUseAria: 'जिस डेटाबेस में पिछला बदलाव {date} था उसे इस्तेमाल करें',
  databaseBack: 'पहले वाले पर लौटें',
  databaseUse: 'यह इस्तेमाल करें',
  databaseChoose: 'वापस लाया डेटाबेस चुनें',
  databaseWaiting: 'आपकी पसंद का इंतज़ार है या डेटाबेस जाँचा जा रहा है…'
}
export const PRIVACY_BACKUP_MESSAGES: ScreenCatalogue<PrivacyBackupKey> = { en, hi }

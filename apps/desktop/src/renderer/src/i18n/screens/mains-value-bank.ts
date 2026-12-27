import type { ScreenCatalogue } from './types'

const en = {
  error:
    'Could not verify or change this local source. Reload the bank; stale entries can still be deleted.',
  deleted: 'Entry deleted.',
  saved: 'Saved owner labels. Source must be checked again before use.',
  withdrawn: 'Attestation withdrawn. Entry is not owner-attested.',
  attested: 'Owner-attested against the exact source.',
  draftChanged:
    'Draft changed while checking the source. Nothing was inserted; review the entry again.',
  appended: 'Appended to unsaved answer. Save draft when ready.',
  open: 'Open value-addition bank',
  close: 'Close value-addition bank',
  currentReview: 'Current local source review',
  exactPreview: 'Exact source preview',
  confirmUpdate: 'Confirm label update',
  confirmSave: 'Confirm save entry',
  title: 'Local value-addition bank',
  intro:
    'Keep authorized PDF paragraphs for your own Mains practice. Categories and notes are owner labels, not verification of facts or attribution. Nothing is saved or inserted without your action.',
  reload: 'Reload bank',
  searchMeta: 'Search bank metadata (category, document, tags)',
  search: 'Search bank',
  reviewSource: 'Review source',
  deleteEntry: 'Delete entry',
  confirmDelete: 'Confirm delete bank entry',
  cancelDelete: 'Cancel deletion',
  addPDF: 'Add a PDF paragraph',
  pdfLabel: 'Authorized local PDF',
  chooseLibrary: 'Choose from Library',
  pdfPage: 'PDF page',
  chooseParagraph: 'Choose paragraph',
  category: 'Category',
  privateNote: 'Private owner note',
  tagsLabel: 'Tags (comma-separated, optional)',
  saveConsent: 'I have reviewed this exact authorized passage and want to save these labels.',
  ownerAttest:
    'Owner-attested: you personally checked this fact or attribution against the exact source above.',
  withdrawAttest: 'Withdraw attestation',
  notAttest: 'Not owner-attested. Saving labels does not verify a fact or attribution.',
  attestConsent:
    'I personally checked this fact or attribution against the exact source above and attest it is accurate.',
  attest: 'Attest as owner',
  appendDisclaimer:
    'Append the exact passage and local source to your unsaved draft. This will not save, submit or grade it.',
  append: 'Recheck and append to draft',
  cancelReview: 'Cancel source review',
  checking: 'Checking local source…',
  region: 'Value-addition bank',
  searchMetaAria: 'Search bank metadata',
  tagsAria: 'Tags',
  judgment: 'judgment',
  report: 'report',
  committee: 'committee',
  quote: 'quote',
  stat: 'stat',
  ownerAttested: 'owner-attested',
  notOwnerAttested: 'not owner-attested',
  entryMeta:
    'Entry {index} · {category} · {document} · page {page} · needs source check · {attestation}',
  entryTags: ' · tags: {tags}',
  reviewLabel: 'Review source for entry {index}: {document} page {page}',
  deleteLabel: 'Delete entry {index}: {document} page {page}',
  deleteConfirmation:
    'Delete saved entry {index} · {category} · {document} · page {page}? This does not delete the PDF or edit your answer.',
  previewParagraph: 'Preview paragraph {index}',
  previewMeta: '{document} · page {page}'
} as const

export type MainsValueBankMessageKey = keyof typeof en

const hi: Record<MainsValueBankMessageKey, string> = {
  error:
    'यह स्थानीय स्रोत जाँचा या बदला नहीं जा सका। बैंक फिर लोड करें; पुराने रिकॉर्ड अब भी हटा सकते हैं।',
  deleted: 'प्रविष्टि हटाई गई।',
  saved: 'आपके लेबल सहेजे गए। उपयोग से पहले स्रोत फिर जाँचना होगा।',
  withdrawn: 'प्रमाणन वापस लिया गया। प्रविष्टि आपके द्वारा प्रमाणित नहीं है।',
  attested: 'सटीक स्रोत के आधार पर आपने प्रमाणित किया।',
  draftChanged: 'स्रोत जाँच के दौरान ड्राफ्ट बदल गया। कुछ नहीं जोड़ा गया; प्रविष्टि फिर जाँचें।',
  appended: 'बिना सहेजे उत्तर में जोड़ा गया। तैयार होने पर ड्राफ्ट सहेजें।',
  open: 'Value-addition बैंक खोलें',
  close: 'Value-addition बैंक बंद करें',
  currentReview: 'वर्तमान स्थानीय स्रोत समीक्षा',
  exactPreview: 'सटीक स्रोत पूर्वावलोकन',
  confirmUpdate: 'लेबल बदलाव की पुष्टि करें',
  confirmSave: 'प्रविष्टि सहेजने की पुष्टि करें',
  title: 'स्थानीय Value-addition बैंक',
  intro:
    'अपने Mains अभ्यास के लिए अधिकृत PDF के अंश रखें। श्रेणियाँ और नोट्स आपके लेबल हैं, तथ्यों या श्रेय की पुष्टि नहीं। आपके कदम के बिना कुछ सहेजा या जोड़ा नहीं जाता।',
  reload: 'बैंक फिर लोड करें',
  searchMeta: 'बैंक की जानकारी खोजें (श्रेणी, दस्तावेज़, टैग)',
  search: 'बैंक में खोजें',
  reviewSource: 'स्रोत की समीक्षा करें',
  deleteEntry: 'प्रविष्टि हटाएँ',
  confirmDelete: 'बैंक प्रविष्टि हटाने की पुष्टि करें',
  cancelDelete: 'हटाना रद्द करें',
  addPDF: 'PDF का अंश जोड़ें',
  pdfLabel: 'अधिकृत स्थानीय PDF',
  chooseLibrary: 'Library से चुनें',
  pdfPage: 'PDF पेज',
  chooseParagraph: 'अंश चुनें',
  category: 'श्रेणी',
  privateNote: 'आपका निजी नोट',
  tagsLabel: 'टैग (कॉमा से अलग, वैकल्पिक)',
  saveConsent: 'मैंने इस सटीक अधिकृत अंश को जाँचा है और ये लेबल सहेजना चाहता हूँ।',
  ownerAttest:
    'आपने प्रमाणित किया: आपने ऊपर के सटीक स्रोत के आधार पर इस तथ्य या श्रेय को स्वयं जाँचा है।',
  withdrawAttest: 'प्रमाणन वापस लें',
  notAttest: 'आपने प्रमाणित नहीं किया है। लेबल सहेजना तथ्य या श्रेय की पुष्टि नहीं है।',
  attestConsent:
    'मैंने ऊपर के सटीक स्रोत के आधार पर इस तथ्य या श्रेय को स्वयं जाँचा है और प्रमाणित करता हूँ कि यह सटीक है।',
  attest: 'स्वयं प्रमाणित करें',
  appendDisclaimer:
    'सटीक अंश और स्थानीय स्रोत अपने बिना सहेजे ड्राफ्ट में जोड़ें। इससे ड्राफ्ट न सहेजा जाएगा, न जमा होगा, न ग्रेड मिलेगा।',
  append: 'फिर जाँचें और ड्राफ्ट में जोड़ें',
  cancelReview: 'स्रोत समीक्षा रद्द करें',
  checking: 'स्थानीय स्रोत जाँचा जा रहा है…',
  region: 'Value-addition बैंक',
  searchMetaAria: 'बैंक की जानकारी खोजें',
  tagsAria: 'टैग',
  judgment: 'निर्णय',
  report: 'रिपोर्ट',
  committee: 'समिति',
  quote: 'उद्धरण',
  stat: 'आँकड़ा',
  ownerAttested: 'आपके द्वारा प्रमाणित',
  notOwnerAttested: 'आपके द्वारा प्रमाणित नहीं',
  entryMeta:
    'प्रविष्टि {index} · {category} · {document} · पेज {page} · स्रोत जाँचना बाकी · {attestation}',
  entryTags: ' · टैग: {tags}',
  reviewLabel: 'प्रविष्टि {index} का स्रोत जाँचें: {document} पेज {page}',
  deleteLabel: 'प्रविष्टि {index} हटाएँ: {document} पेज {page}',
  deleteConfirmation:
    'सहेजी प्रविष्टि {index} · {category} · {document} · पेज {page} हटाएँ? इससे PDF नहीं हटेगी और आपका उत्तर नहीं बदलेगा।',
  previewParagraph: 'अंश {index} का पूर्वावलोकन',
  previewMeta: '{document} · पेज {page}'
}

export const MAINS_VALUE_BANK_MESSAGES: ScreenCatalogue<MainsValueBankMessageKey> = { en, hi }

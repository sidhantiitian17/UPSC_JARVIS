import { CHOICES, type Picks } from './lab-model'

// UPSC final keys, Series A page only, for the exact pinned Series A booklets.
// Read by OCR, then all 180 letters were compared with the official page on 2026-12-24.
// Keys found only on third-party mirrors (2024) are deliberately not included.
type Key = { series: 'A'; url: string; sha256: string; letters: string }
export const bookletKeys: Record<string, Key | undefined> = {
  gs25: {
    series: 'A',
    url: 'https://www.upsc.gov.in/uploads/2026/05/AnsKeyCivilServicesP-Exam-2025-GeneralStudies-I-130526-1.pdf',
    sha256: '38ff7113344aadc2b2e4391f6a46309dea539a2cfe65cd9a2b5a27fc01f430e2',
    letters:
      'BAABDCAAAACCBABCBDBCBCDDCCACCCBCBAACDCBBCDCCBBCDDACCAACDDADBDADCACCABDBCBACBAACDAABBAACDDADDCDADAAAB'
  },
  cs25: {
    series: 'A',
    url: 'https://www.upsc.gov.in/uploads/2026/05/AnsKeyCivilServicesP-Exam-2025-GeneralStudies-II-130526.pdf',
    sha256: 'f65bedecb46381be9ffb86c75e56684eeb834818eceda6580b4a5f90fa31791c',
    letters: 'CDDCCDCBDADADACCBCDCADADCDBDBCDABBBBBBCBBACBDCCDDCBCDDCADBBCACCCCBADDDBDDBDCCAAC'
  }
}

export function officialPicks(book: string): Picks {
  const picks: Picks = {}
  Array.from(bookletKeys[book]?.letters ?? '').forEach((letter, i) => {
    const choice = CHOICES.find((c) => c === letter.toLowerCase())
    if (choice) picks[`${book}-${i + 1}`] = choice
  })
  return picks
}

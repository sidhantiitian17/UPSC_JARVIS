import type { Picks } from './practice-model'

// OCR of page 1, Series A only. X denotes a dropped item.
// The 2024 scans are mirror-only references and cannot supply scores.
type Key = { series: string; official: boolean; url: string; sha256: string; letters: string }
export const bookletKeys: Record<string, Key | undefined> = {
  "gs25": {
    "series": "A",
    "official": true,
    "url": "https://www.upsc.gov.in/uploads/2026/05/AnsKeyCivilServicesP-Exam-2025-GeneralStudies-I-130526-1.pdf",
    "sha256": "38ff7113344aadc2b2e4391f6a46309dea539a2cfe65cd9a2b5a27fc01f430e2",
    "letters": "BAABDCAAAACCBABCBDBCBCDDCCACCCBCBAACDCBBCDCCBBCDDACCAACDDADBDADCACCABDBCBACBAACDAABBAACDDADDCDADAAAB"
  },
  "cs25": {
    "series": "A",
    "official": true,
    "url": "https://www.upsc.gov.in/uploads/2026/05/AnsKeyCivilServicesP-Exam-2025-GeneralStudies-II-130526.pdf",
    "sha256": "f65bedecb46381be9ffb86c75e56684eeb834818eceda6580b4a5f90fa31791c",
    "letters": "CDDCCDCBDADADACCBCDCADADCDBDBCDABBBBBBCBBACBDCCDDCBCDDCADBBCACCCCBADDDBDDBDCCAAC"
  },
  "gs24": {
    "series": "A",
    "official": false,
    "url": "https://forumias.com/blog/wp-content/uploads/2025/05/AnsKey-CivilServicesPExam-2024-GeneralStudies-I-210525.pdf",
    "sha256": "920d4abdd01508f62569e5a8de623fa9f2d5c860da50e57be7285019d342fb84",
    "letters": "DADACBABABAADCDBDBCXCADAAADACABDABDADCDCDCDDBCBCDAAXDBBAXBACDACCBDACDADABDCDDCACCDCBCDBACDADABCCDDBB"
  },
  "cs24": {
    "series": "A",
    "official": false,
    "url": "https://forumias.com/blog/wp-content/uploads/2025/05/AnsKey-CivilServicesPExam-2024-GeneralStudies-II-210525.pdf",
    "sha256": "a9d7e7c6712993baf31dc528947e516e432cbdb034f7d07d636a80d9e538e9e5",
    "letters": "BCCDBDCCDBAABCBADCBCDCDCABDBADDBCADBACDCCDAABBDADCBCCCCCDDCCADCCCDADCDDDACDDADBB"
  }
}

export function officialPicks(book: string): Picks {
  const key = bookletKeys[book]
  if (!key?.official) return {}
  return Object.fromEntries(Array.from(key.letters, (letter, i) =>
    [book + '-' + (i + 1), letter.toLowerCase()]
  ).filter(([, letter]) => /^[abcd]$/.test(letter)))
}

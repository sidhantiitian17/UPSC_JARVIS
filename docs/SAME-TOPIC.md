# The same topic in another book

How the reader opens another book of the subject at the topic of the open page (`library/same_topic.py`,
`library/hindi_terms.py`, spec `specs/subject-books.feature`). No AI and no network is used.

## Method

1. A page is described by its words and word pairs. A word counts more when it is frequent on the open page
   and rare in its own book. The two pages before and after count too, with less weight; the part in view
   counts double.
2. The pages of the other book are ranked by those words (BM25-like). Neighbouring pages support each other,
   because a topic fills a run of pages. Question, reference and index pages count less.
3. The best page opens at the paragraph that says most about the topic. Up to three further places, at least
   four pages apart, are one press away.
4. The best place is then judged: is it the same topic, or only a related one? It is shown plainly, as
   "maybe", or as "not found" with the nearest page offered under that name only.

Word tables are built from the index when needed and live only in memory.

## Measured

Open textbooks (OpenStax, CC BY 4.0) in pairs of the same field. A jump is right when it lands in the section
on the same subject, or one page beside it. The numbers in the code were chosen on the first group only.

| Books | Pages asked | First jump right | Right within four places | Says "not found" | All four wrong |
| --- | --- | --- | --- | --- | --- |
| Six books used for tuning | 809 | 78% | 93% | 2% | 4% |
| Four books kept aside | 377 | 77% | 93% | 2% | 5% |

- Hindi to Hindi: 83% right at the first jump (two halves of the same articles, so easier than real books).
- Hindi to English and back: 53 to 59% at the first jump, about 70% within four. Only common UPSC terms and
  numbers can be compared, so these places are marked "maybe".
- First look at a book of 650 to 1460 pages: 0.6 to 2.4 seconds on the build machine, then ready.

Not measured: real UPSC books, their Hindi editions, books whose text comes from OCR, and low-spec PCs.

## Is it really the same topic?

Three signs decide: how much of the topic stands at the place, whether that is more than what the rest of the
open book has on it, and whether the place leads back to the open page. Their weights and the two limits were
fitted on the six tuning books; the numbers below are from the four books kept aside (every second page).

| Case | Pages | Shown plainly | "maybe" | "not found" |
| --- | --- | --- | --- | --- |
| The first place is right | 167 | 64% | 22% | 14%, still offered as the nearest page |
| The first place is another section | 51 | 45% | 20% | 35% |
| The topic's chapter was taken out of the book | 218 | 17% | 27% | 56% |
| A book on another subject (all books) | 568 | 0% | 1% | 99% |

- Hindi to Hindi, with the article taken out: 1 of 106 pages was shown plainly; all 35 right places were.
- What still cannot be told apart: a chapter that uses the same terms at length for a neighbouring topic.
  About one missing topic in six is still shown plainly. The first words of the paragraph in the list are the
  owner's check.

## Limits

- A scanned book without OCR text cannot be compared; the list says so.
- Hindi set in an old non-Unicode font reads as Latin letters and is not matched.
- Bookmarks and doubts on a line need a PDF with its own text, as highlights do.

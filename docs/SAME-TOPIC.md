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
4. When the pages of a place hold too few of the telling words, the book says "not found" and does not jump.

Word tables are built from the index when needed and live only in memory.

## Measured

Open textbooks (OpenStax, CC BY 4.0) in pairs of the same field. A jump is right when it lands in the section
on the same subject, or one page beside it. The numbers in the code were chosen on the first group only.

| Books | Pages asked | First jump right | Right within four places | Says "not found" | All four wrong |
| --- | --- | --- | --- | --- | --- |
| Six books used for tuning | 809 | 78% | 93% | 2% | 4% |
| Four books kept aside | 377 | 77% | 93% | 2% | 5% |

- A book on an unrelated subject: 12% of the pages still found a place (71 of 568).
- The same subject, with the topic's chapter taken out: 87% still jumped to the nearest related page. Words
  alone cannot tell "related" from "the same". So the list shows the first words of the paragraph it leads to.
- Hindi to Hindi: 83% right at the first jump (two halves of the same articles, so easier than real books).
- Hindi to English and back: 53 to 59% at the first jump, about 70% within four. Only common UPSC terms and
  numbers can be compared, so these places are marked "maybe".
- First look at a book of 650 to 1460 pages: 0.6 to 2.4 seconds on the build machine, then ready.

Not measured: real UPSC books, their Hindi editions, books whose text comes from OCR, and low-spec PCs.

## Limits

- A scanned book without OCR text cannot be compared; the list says so.
- Hindi set in an old non-Unicode font reads as Latin letters and is not matched.
- Bookmarks and doubts on a line need a PDF with its own text, as highlights do.

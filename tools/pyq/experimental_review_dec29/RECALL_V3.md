# Literal candidate recall V3 (untuned, experiment only)

Build a single in-memory global FTS5 index from caller-authorized native
paragraphs, with at most 44 editions, bounded rows/bytes, canonical
citations and exact original text/alias preservation. Duplicate aliases
must be resolved to canonical groups by the caller beforehand. The index
is set query-only after staging. It never opens source files or authenticates
input provenance.

Queries use only internally constructed, bound MATCH expressions with
alphanumeric literal tokens enclosed in quotes and fixed AND operators.
FTS5 phrase adjacency uses the tokenizer, not exact punctuation or byte
matching. Preserve polarity tokens; no semantic contradiction or entailment
claim. A term must be observed and not in more than 80 percent of passages
to qualify for rare lexical forms; missing or overcommon-only signal can
abstain. English-focused bounded literal search does not imply translation.

Per question: at most six clause, four anchor phrase, four fallback, four
textual-option phrase, four textual-option fallback, and two broad forms.
Numeric/roman combinations and count-only choices are excluded. More than
four distinct textual choices are not expanded. Each form gets at most
eight corpus-wide BM25 hits. BM25 order is used only within each form;
rank position and hit count are deterministic merge signals. Round-robin
reserves up to two unique candidates per eligible textual option (zero if
none fit); no option is declared correct, and alias editions also count
toward the max two proposals per edition. Total proposals at most twelve.

The output is tentative review-only; no import, source assertion, verified
tag, or answer prediction. Exact paragraph matching, relation checking and
owner review are separate. No tuning or actual corpus/held-out evaluation
was used. Seal source before any frozen-set evaluation; run against the
same authorized corpus and full predeclared denominator alongside fixed
baseline. All fixtures are fictional.

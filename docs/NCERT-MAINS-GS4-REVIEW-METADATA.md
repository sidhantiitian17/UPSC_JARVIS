# GS-IV English EN24 metadata review (read-only)

Stacked on the GS-I metadata review slot. The single additional known schema is
`private-gs4-en24-independent-score-and-candidate-qa-v1`.
It describes 24 independent source score scopes and 22 convention-exact,
unheld candidate reviews. Only the exact audited 24 printed scope IDs on physical page 2 are accepted; the specific two non-exact scopes remain excluded, not merely any two scopes. The source
physical page is distinct from the NCERT book page. The printed number and
subpart come only from the declared English scope. All duplicated source and
score fields on review rows must agree with the associated score row, including
year, source/frame/crop/reference/raw/OCR hashes and exactness metrics. Aggregate
counts must agree. A stable edition index may cover several chapter PDFs;
paragraph identity must nevertheless match its exact edition/PDF/page/text
digest.

The earlier two-scope pilot schema is not supported: its semantic candidate
page field is different from the source page field and independent original
source evidence is required before supporting that cross-binding.

The viewer is a bounded, explicit local selection, in memory only.
It does not execute embedded reproduction source strings, render arbitrary
notes, map to database IDs, access source text, call the API, open a Reader
highlight, save a tag, or change review/verification flags. GS-I behavior and
the Prelims workflow remain separate. These are untrusted imported metadata
claims, not authenticated local proof, actual source coverage, or actual tags.
No original source PDF, scan, transcription, question, paragraph text or
private receipt is checked into the repository. Native Windows/Electron has
not been exercised.

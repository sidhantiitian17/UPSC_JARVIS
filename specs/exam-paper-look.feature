Feature: PYQ Lab and Mains Lab questions look like a real UPSC paper
  Owner direction (2027-01-01): PYQ Lab and Mains Lab questions must look
  like a real paper so the test feels real — paper layout, headings,
  question numbering, marks and word-limit where the paper carries them,
  and Prelims options in paper format — not app cards. The look must never
  invent provenance: a mixed or partial set says so on the sheet, marks and
  penalties print only when the question data carries them, and the
  PYQ-to-NCERT page click with its tag proof keeps working unchanged.

  Scenario: A Prelims practice set reads as a question paper
    Given imported Prelims questions shown in PYQ Lab practice, bookmarks,
      progress, archive or a timed test
    When the questions render
    Then they sit on one paper sheet headed as a Civil Services
      (Preliminary) Examination paper with the GS Paper-I or CSAT Paper-II
      subtitle, time allowed and maximum marks only when known, and paper
      instructions
    And questions are numbered in paper order with their original year and
      question number kept as a small provenance line
    And options print as (a), (b), (c), (d) and stay clickable, with the
      picked option visibly marked and the verified key shown only after
      answering or submitting, as before

  Scenario: A mixed or partial set never poses as an official paper
    Given questions from more than one year, a filtered subset, a random
      sample or a shuffled timed test
    When the paper sheet renders
    Then its heading or note says plainly that it is a practice set
      assembled in the app, not the complete official booklet
    And no maximum marks, per-question marks or negative-marking figure is
      printed unless the loaded question data carries it

  Scenario: The PYQ to NCERT click survives the paper look
    Given a question with a bundled NCERT page tag
    When the owner is not inside a running timed test
    Then the tag proof (book, chapter file, PDF page, paragraph, line,
      anchor, match reason, machine-draft label) still shows beside the
      question, visually separate from the printed paper
    And "Open NCERT page N in the reader" still opens that exact page, or
      says plainly why it cannot, exactly as before

  Scenario: A Mains full paper reads as a Mains question paper
    Given a started 20-question, 250-mark, 180-minute full paper
    When a question is open
    Then it sits on a paper sheet headed as a Civil Services (Main)
      Examination practice paper with time allowed, maximum marks and
      instructions, and the sheet says it is the owner's own practice
      paper, not an official UPSC paper
    And the question prints as "Q.<number>" with "(Answer in 150 words)"
      or "(Answer in 250 words)" and its marks at the right margin, the
      way the printed Mains paper carries them
    And the navigator, answer draft, save, revisit and finish flows are
      unchanged

  Scenario: A single Mains practice question reads as a paper question
    Given a timed Mains practice attempt from a manual prompt or the
      question bank
    When the attempt is open
    Then the prompt prints on a paper sheet as "Q.1" with its word limit
      and marks, and its source (manual prompt or saved bank question,
      with year/paper/question details when the bank carries them) stays
      visible outside the printed question

  Scenario: Imported question text prints readable, not as raw OCR lines
    Given an imported Prelims question whose stored text carries OCR line
      breaks, a hyphenated word split across lines, or stray marks
    When the question prints on the paper sheet
    Then the stem and options read as continuous paper text with numbered
      statements still on their own lines, without changing the stored
      question or inventing wording
    And a question with a blank or duplicated option is not offered for
      practice, only for archive review

  Scenario: An empty practice bank offers the import where the owner stands
    Given no Prelims questions have been imported yet
    When Question practice opens
    Then it says so and offers importing the PYQ dataset in place, instead
      of sending the owner back to hunt for the import button

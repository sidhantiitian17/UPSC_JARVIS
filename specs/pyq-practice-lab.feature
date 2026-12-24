Feature: PYQ practice lab with original booklets
  Ported from PR #1. Scores are practice scores, never predicted UPSC marks.

  Scenario: Find questions
    Given imported Prelims questions
    When the owner filters by paper, year, subject, theme, microtheme or search term
    Then matching readable questions appear
    And unrelated branches on the same question cannot satisfy a single filter path
    And inferred subjects are labelled as suggestions, never written to the syllabus

  Scenario: Only a trusted key can score
    When the owner answers a corpus question
    Then only an owner-verified answer contributes to the practice score
    And OCR drafts, imported suggestions and unverified keys stay unscored

  Scenario: Timed test
    When the owner starts a timed test from the results
    Then answers stay hidden until submission or timeout
    And the review separates correct, wrong, skipped and unscored responses

  Scenario: Download an original booklet only on request
    Given a paper with a pinned UPSC address and digest
    When the owner presses download
    Then the app fetches only that pinned address and refuses redirects
    And bytes that do not match the pinned digest are never saved or shown
    And a saved copy reopens offline without another download
    And opening the lab, or a paper that is not saved, never starts a download

  Scenario: Score the 2025 Series A booklets
    When the owner submits a 2025 GS I or CSAT answer sheet
    Then the UPSC final key for Series A scores it as a practice score
    And the key shows its official source, digest and that it was read by OCR and checked
    And every other booklet and any private PDF stays unscored

  Scenario: Worked solutions
    When the owner studies or reviews a booklet with written solutions
    Then English or Hindi working is available and labelled unofficial

  Scenario: History survives a restart
    Given a saved bookmark, note and timed attempt
    When the owner reopens the lab
    Then they are restored from the local database
    And a stale window cannot overwrite a later save

  Scenario: History follows the existing privacy and backup rules
    When the owner deletes Study history
    Then lab answers, notes, bookmarks and attempts are removed
    And a schema 27 backup restores them
    And schema 21 to 26 backups upgrade with an empty lab history

  Scenario: Full-length mock with negative marking
    Given a saved 2025 booklet opened as a 100-question GS or 80-question CSAT sheet
    When the owner keeps the default penalty of one third or picks another before starting
    And submits or runs out of time
    Then the result shows marks out of 200, correct, wrong, blank and time taken as a practice score
    And a CSAT result shows the 33% qualifying line of 66 marks
    And the result is kept in the lab journal across a restart

  Scenario: A paper without an official key has no marks
    Given a booklet or private PDF without an official key
    When the owner submits it
    Then only answered, blank and time taken are shown
    And no penalty choice is offered

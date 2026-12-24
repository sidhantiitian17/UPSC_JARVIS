Feature: Local Prelims practice
  Scenario: Find questions
    Given imported Prelims papers and accepted syllabus tags
    When I choose a paper, year, subject, theme, microtheme or search term
    Then matching questions appear without failed OCR rows
    And unrelated branches on the same question cannot satisfy a single filter path

  Scenario: Quick practice
    When I request random questions
    Then I receive at most fifteen distinct questions
    And only verified keys contribute to my practice score

  Scenario: Test
    When I start a test from results
    Then answers remain hidden until I finish
    And I can review answers, skipped questions and bookmarks

  Scenario: Reopen local study history
    Given I save a bookmark, explanation and timed attempt
    When I reopen practice
    Then my selections, notes and attempt history are restored from SQLite
    And a stale tab cannot overwrite a later save

  Scenario: Browse incomplete papers
    When an imported record has failed OCR
    Then its raw text is searchable in the archive but it cannot be scored
    And inferred subjects are labelled separately from accepted syllabus tags

  Scenario: Sit a custom mock
    When I choose a duration and size or open a local PDF
    Then I can mark answers until submission or timeout
    And the review separates skipped and unverified responses from scored answers

  Scenario: Read a complete original bilingual booklet
    Given an original CSE Prelims paper with a pinned UPSC URL and digest
    When I open the paper
    Then the application checks the bytes before showing the original pages
    And a matching local copy is reusable offline
    And unknown paper IDs and altered files cannot be served

  Scenario: Review a booklet without trusting OCR numbering
    When I submit a recognised Series A booklet
    Then only the matching directly sourced final key can score my sheet
    And mirror-only keys are identified as references
    And bilingual explanations are available after submission where written

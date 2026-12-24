Feature: Find a local reading source for a verified PYQ
  A lexical match suggests where to read. It does not answer the question or verify the match.

  Scenario: Find relevant passages without network access
    Given a verified PYQ that records an official UPSC PDF URL and source digest
    And the owner imported PDFs with matching and unrelated paragraphs
    When the owner looks for sources
    Then the best matching passages show the PDF title, page, exact excerpt and matched stem terms
    And weak matches and words only in an answer option do not count
    And the question's answer and existing syllabus tags do not change

  Scenario: A source link requires a separate owner decision
    Given an eligible suggested passage
    When the owner saves the passage twice
    Then exactly one saved source edge exists
    And the owner may remove it
    And a different unrelated passage cannot be saved as a matching source

  Scenario: Stale links are removed
    Given the owner saved a passage against a verified PYQ
    When the PYQ text changes or the owner clears their library
    Then the link is removed and cannot silently reappear

  Scenario: No matches for an unverified question
    Given a parsed question or a question missing official provenance
    Then looking for passages is refused with a reason

  Scenario: Jump to a passage from the PYQ editor
    Given the owner sees a suggested passage
    Then it is labelled a lexical match, not a verified answer source
    And the existing Study reader opens at the cited page when requested

Feature: Practice recall from the exact edition of an owner-linked local PDF
  A saved headline and a syllabus topic do not prove an article fact.
  These questions are optional local practice. No external fetch, model, score storage or rewards.

  Scenario: A confirmed local passage can supply an exact cloze question
    Given the owner connected a saved headline to a passage in a local PDF
    And its exact indexed edition and offsets still match the local file
    When the owner explicitly starts linked-passage revision
    Then deterministic questions contain no revealed answers
    And checking choices reveals the exact original quote with its local document, page, hash and offsets
    And there is no gate, XP, FSRS, or verified reading effect

  Scenario: Missing or changed evidence is pending, never graded
    Given a headline is unlinked, has only a syllabus tag, or its source passage cannot be confirmed
    Then no source-backed question or answer is invented
    When any selected link or actual PDF bytes change between question and review
    Then the previous answer receipt remains pending and there is no grade

  Scenario: A stale check does not open any newly linked file
    Given a practice receipt has already been issued
    And the owner confirms another local PDF link afterwards
    When the previous receipt is submitted
    Then the metadata/index receipt mismatch is identified before opening either PDF
    And nothing is graded from the old exercise

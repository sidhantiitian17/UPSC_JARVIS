Feature: Owner-written distractor reasons
  Scenario: Save a private reason after a current scored answer
    Given a completed owner-confirmed scored local question with an exact paper and option revision
    Then I may explicitly open the three distractors, type my own reasons and save
    And a subsequent scored receipt of the same revision can retrieve those reasons
    But a pending, skipped, unscored or changed receipt reveals no notes
    And a save with a stale revision or edit version fails without changing notes
    And notes never count toward grade or XP, and enter Review only when I explicitly enrol them
    When I delete Study history, the private notes disappear with their receipt
    And a current private backup preserves the saved reasons

  Scenario: An AI draft is ephemeral and unverified
    Given a completed owner-confirmed scored local question
    When I explicitly ask for an AI draft of distractor reasons
    Then the draft is labelled unverified and not saved
    And it is never labelled verified and never persisted raw, in notes, cache or Review
    And it is not copied into my own reasons for me
    But without a usable model I get a plain notice and no invented draft
    And a pending or changed receipt cannot ask for a draft

  Scenario: Browse and search my saved reasons
    Given saved owner reasons on current question revisions
    Then I can browse them newest paper first and search my words, the stem or an option
    But reasons on a changed revision are not shown against the new options
    And an AI draft never appears in browse or search

  Scenario: Enrol saved owner reasons in FSRS Review
    Given saved owner reasons on a current scored receipt
    When I explicitly enrol them with the exact revision and version
    Then one Review card for that exact question is due without an invented rating
    And enrolling again returns the same card instead of a second one
    And the Review explanation shows my saved reasons, read live, not a copied AI draft
    But enrolling with no saved reasons, a stale version or no confirmation fails

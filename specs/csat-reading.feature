Feature: Original passage-grounded CSAT reading practice
  Scenario: Choose distinct fictional passages
    Given the owner chooses reading comprehension and 5 or 10 questions
    Then every passage is fictional and self-contained
    And every question has one supported answer among four distinct choices
    And the exact source sentence and its rationale are revealed only after submission
    And the local immutable practice receipt creates no score, XP, card or permanent record

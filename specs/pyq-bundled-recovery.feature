Feature: Recover bundled Prelims without promoting OCR to truth
  Scenario: Independent questions survive noisy neighbours
    Given failed OCR records including inline Roman lists and merged questions
    When I repair a copy and import it
    Then complete printed questions are parsed with original raw text
    And ambiguous numbers and incomplete options remain for review
    And no answer or verification is supplied

  Scenario: Owner checks a bundled question
    Given a bundled paper with a pinned UPSC edition
    When I compare the number, text and option order with the saved PDF page
    Then I can save a review and separately verify that exact question
    But a missing or mismatched booklet or a subsequent prompt edit prevents verification

  Scenario: UPSC moved the pinned booklet
    Given a bundled 2025 GS paper using the current UPSC uploads link
    Then all 90 records import under the same edition and require comparison
    But the wrong digest or another official paper URL rejects the entire batch

  Scenario: Reading into an empty bank uses the current UPSC citation
    When I reread a pinned booklet into an empty bank
    Then a missing cached page prevents review
    And editing the text without comparison cannot enable verification

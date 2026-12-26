Feature: Hindi UI of the PYQ workspace, review editor and trainers
  Scenario: Change interface language while reviewing the original question
    Given an imported paper and an opened question editor
    When the screen changes from English to Hindi and the owner saves their answer
    Then the labels and authored notices are in Hindi
    And the raw question, answer choice, option text and source remain unchanged
    And switching language requests nothing and saves nothing by itself
    And switching back shows the same saved state

  Scenario: Change CSAT interface language during timed practice
    Given an explicitly started timed practice set with a selected option
    When the language changes
    Then the countdown, choice and raw question remain in place
    And confirming uses the same session, position and choice without changing the score or deadline

  Scenario: Change statement trainer interface language during an exact-source round
    Given an unanswered source-matching round and a marked statement count
    When the owner changes language and submits
    Then the matching/altered-wording labels and outcome follow their language
    And the original source lines, question fingerprint, chosen count and marks are preserved
    And neither the round nor the receipt is regenerated just by a language switch

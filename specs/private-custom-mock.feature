Feature: Private owner-provided custom mock
  Scenario: Validate exact owner questions before practice
    Given the owner enters bounded JSON and confirms authorized use
    When the owner previews it
    Then only valid distinct questions with four unique choices and explicit answer indexes are accepted
    And subsequent edits invalidate the preview
  Scenario: Practice with transparent exact marking
    Given the owner starts a previewed set with explicit marks and penalty
    When the owner submits or the optional monotonic deadline expires
    Then correct, wrong and skipped answers produce exact hundredths of a practice mark
    And no keys appear during practice
    And no session, marks, keys or files are persisted or sent over the network
  Scenario: Leave the mock
    When the owner goes back or navigates away
    Then the transient owner content and countdown are discarded

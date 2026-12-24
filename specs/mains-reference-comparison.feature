Feature: Private Mains reference comparison
  Scenario: Compare a submitted answer with a user-authorized reference
    Given I am reviewing one exact submitted answer
    When I open reference comparison, confirm the text is mine or authorized for private use,
    and provide a short UTF-8 text file or paste a passage
    And I explicitly choose to compare
    Then the submitted answer and reference show side by side where space permits
    And they are labelled as my submitted text and a user-supplied unverified reference
    And there is no mark, AI feedback, change to my answer, or egress
  Scenario: Refuse invalid reference inputs without reading oversized files
    Given I am adding a reference
    Then the text input and local text file are gated by my explicit rights confirmation
    And blank, oversized, non-text or invalid UTF-8 inputs do not appear as a comparison
    And a failed file read does not leave the comparison busy or prevent pasting
    And literal HTML in authorized text is displayed as text, not interpreted as markup
  Scenario: Discard the session-only reference
    Given I load or type a reference or have a file read in progress
    When I clear or close the comparison, uncheck permission, change answer revision, or leave Mains
    Then the reference is discarded in app memory and cannot appear in the next session
    And no value is persisted in the answer, user profile, archive, logs or application storage

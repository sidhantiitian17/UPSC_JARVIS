Feature: Private spoken rehearsal
  Scenario: Opt in to a single spoken answer
    Given the owner enabled the microphone preview
    When I explicitly consent and start recording on a classic question
    Then I can stop and replay up to one minute locally
    And changing question or privacy generation clears the recording

  Scenario: No permission or device
    Given microphone access is disabled, denied or missing
    When I try to record
    Then my editable typed draft is preserved and I can continue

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

  Scenario: Analyse one recording offline
    Given I opt in to local analysis before recording
    When I stop speaking with the local model installed
    Then I see a transcript, words per minute, internal pauses, likely fillers and pitch variation
    And my typed answer stays unchanged
    And discarding also clears pending or completed results

  Scenario: No local recognizer
    When I stop an opted-in recording without a configured model
    Then playback and typing still work without downloading anything

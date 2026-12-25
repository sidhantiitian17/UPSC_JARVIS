Feature: Optional local vision in classic practice
  Scenario: Calibrate before giving cues
    Given I allow the camera for this question and have local models
    When I sit upright looking at the lens for five visible samples
    Then I see estimated eye contact, posture, hand motion and relative head angles
    And hidden hands are not counted as steady
    And stopping, losing focus or changing question clears capture and calibration

  Scenario: Camera unavailable
    When permission is denied or a required model is missing
    Then I can keep editing my answer and retry with fresh consent

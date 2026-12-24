Feature: Offline directive coaching for the active Mains question
  Scenario: Recognizable single leading directive
    Given the exact selected practice prompt starts with Discuss or another supported directive
    When the owner opens Directive coach
    Then the leading directive is a suggested starting point with original structure prompts
    And no marks, official rubric, saved state, or model call is created

  Scenario: Ambiguous, compound or unrecognized wording
    Given a prompt with multiple directive phrases or no recognized leading directive
    When the coach opens
    Then it does not choose a directive automatically
    And the owner may choose any supported guide manually while considering all demands

  Scenario: A different question starts
    Given a manual directive choice for one practice attempt
    When a different exact practice prompt is opened
    Then the choice is cleared and the new prompt is evaluated independently

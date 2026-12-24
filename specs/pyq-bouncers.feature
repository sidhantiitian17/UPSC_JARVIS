Feature: Owner-curated Bouncer revision set
  A Bouncer is a question the owner chose for skip practice, not a model label or prediction.

  Scenario: Save a verified prompt explicitly without requiring an answer key
    Given an owner-verified readable Prelims GS-I prompt
    When the owner saves it to Bouncers
    Then the exact current revision is marked once, without changing the question or its key
    And starting practice still follows the ordinary owner-confirmed scoring and skip rules

  Scenario: Do not restart from an obsolete marker
    Given a saved Bouncer that has changed since it was marked
    Then it is shown as needing review and cannot start from the Bouncer shortcut
    When the owner verifies and explicitly re-marks the question
    Then the current revision is eligible again, with no duplicate marker

  Scenario: Remove local labels without deleting the PYQ
    When the owner removes the label or clears Study history
    Then the marker is removed without altering the original question or its accepted tags

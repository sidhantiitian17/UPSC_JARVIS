Feature: private manual specialty writing outlines
  Scenario: outline a question without an automated grade
    Given an empty local profile
    When the owner selects Sociology, Essay or Ethics
    Then the local worksheet provides the mode-specific planning prompts
    When the owner saves an explicitly authored or privately authorized question and notes
    Then the exact notes can be reopened
    And no grade, XP, timed attempt, or model usage is created
  Scenario: stale edits and privacy
    Given a saved outline
    When a different editor changes or removes it
    Then an old generation or revision cannot overwrite the later draft
    And individual removal leaves Mains attempts and other modes intact
    And confirmed Mains practice deletion removes all outlines
  Scenario: explicitly start timed practice from an unchanged saved outline
    Given an unchanged saved specialty outline and no active draft
    When the owner chooses a 10- or 15-mark format and starts timed practice
    Then the original prompt and the outline identity and revision persist on the timed attempt
    And the answer is blank and the outline notes are not copied
    And editing or deleting the outline later cannot rewrite the attempt
    And deletion of the attempt or Mains practice removes its outline source
  Scenario: refuse stale selections and never auto-start
    Given an outline changed since the owner selected it
    When the owner tries to start from the old revision
    Then no attempt is created
    And a second start is refused while a draft is active

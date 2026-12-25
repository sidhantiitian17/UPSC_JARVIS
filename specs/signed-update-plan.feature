Feature: Offline verification and interruption recovery of a signed update plan
  Scenario: Refuse an untrusted or stale candidate
    Given no publisher key configured in the app or a manifest from another key
    Then publisher verification is unavailable
    And altered, duplicate-field, noncanonical or mismatched release metadata cannot stage

  Scenario: Stage only after rechecking the exact release and local profile
    Given an offline signed artifact fixture and a newer stable release
    When the trusted recheck identifies different bytes, an older release or another profile
    Then the fixture journal remains on the last verified stable slot

  Scenario: Recover an interrupted tentative fixture plan
    Given two separately verified fixture artifacts and exact owner confirmation
    When the candidate is staged and the tentative journal is written
    And completion evidence is absent or the process stops before publishing
    Then reopening the plan retains or recovers the last verified stable slot
    And no installer is launched or real binary rollback is claimed

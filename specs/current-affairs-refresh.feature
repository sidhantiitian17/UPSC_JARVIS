Feature: Explicit current-affairs refresh (WU-P06-001b)
  Scenario: Deny by default
    Given no publisher approvals ship with the sidecar
    When an authenticated owner requests a refresh even with opt-in
    Then no network request is made and offline import remains available

  Scenario: Refresh one reviewed feed
    Given an exact feed approval and one-time consent
    When robots permits access to the registered feed
    Then only bounded headline metadata enters the existing digest
    And another refresh counts duplicates without opening articles

  Scenario: Stop on denial or failure
    Given a controlled approved feed
    When robots is missing or restrictive, a redirect occurs, or XML is unsafe
    Then the digest remains unchanged
    And only transient errors may retry once after backoff
    And a privacy wipe during retrieval cancels the import

  Scenario: Consent from the desktop
    Given a selected source with a reviewed feed
    When I explicitly consent and refresh once
    Then consent resets and the digest labels live and offline headlines separately
    And the original provenance survives duplicates and restart
    And unapproved sources offer no live action

  Scenario: Follow the first import through derived views
    Given a live item published at 18:31 UTC on 31 December and a local snapshot
    Then the January IST review and compilation identify each origin separately
    And reading, study links, brief, tracker and place pins retain the live origin

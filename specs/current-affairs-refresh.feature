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

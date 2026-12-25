Feature: Local platform status
  Scenario: Check costs and releases
    Given calls and cache hits across local days
    Then Settings shows calls and tokens by day, provider and task beside provider limits
    And each component shows its version or unavailable and opens only its release page

  Scenario: Quarantine until owner correction
    When I report a PYQ, review card, digest story or Ask answer as wrong
    Then it is excluded from practice or reuse even after restart
    And only explicit confirmation of a fix restores it

  Scenario: Preserve headline origin through quarantine
    Given a saved publisher headline or an owner-supplied snapshot
    When I report the headline as wrong
    Then related practice cannot use it until I confirm a fix
    And the restored headline has its original provenance

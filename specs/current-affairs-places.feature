Feature: Owner-managed places in news (M8.9)
  Scenario: Pin a coordinate pair to an exact saved headline
    Given a dated owner-supplied offline headline snapshot
    When the owner supplies a nonempty label, finite latitude in [-90,90] and longitude in [-180,180], and confirms
    Then a bounded local pin is saved only if source identifier, URL, title and publication time match exactly
    And no coordinate, geography, accuracy or article claim is inferred
    And no external map, feed or geocoding request is made

  Scenario: Handle stale or unwanted records
    Given a saved immutable pin
    When its source no longer matches
    Then the original snapshot is marked stale and the source link is unavailable in the list
    And the owner can explicitly remove only that pin
    And cancelling does not remove anything

  Scenario: Private study backup and deletion
    Given owner place pins in the local study database
    Then a local study backup preserves pins alongside the exact headline metadata
    And current affairs privacy deletion clears the headline records and places
    And removing one place does not delete the headline or other study records

  Scenario: Unreadable persisted pins remain deletable
    Given the saved pin record is corrupt or incomplete
    When the owner opens Privacy
    Then the unreadable record counts as one stored record
    And the current-affairs clear action can remove it
    And listing or mutating places refuses without returning private raw content

  Scenario: Review pins without remote tiles
    When the owner opens Places in news
    Then a versioned, attributed India state outline shows numbered pins in its viewport
    And out-of-frame pins remain in the list without being moved onto the map

Feature: Local study durability with synthetic history and recoverable faults
  Scenario: Failed transaction commits do not leave uncommitted data or block the next request
    Given a file database with a deferred integrity constraint
    When its commit fails
    Then none of that transaction is visible or later committed
    And a subsequent valid transaction succeeds

  Scenario: Process interruption and disk-full faults are confined to a synthetic profile
    When a test child is stopped after one committed and one uncommitted write
    Then reopening preserves the committed row and not the uncommitted row
    When a simulated ENOSPC interrupts archive construction
    Then the original database remains usable and no partial archive is published

  Scenario: Previous schema history upgrades and a year of study survives a full-copy round trip
    Given a prior schema snapshot and a generated profile of 365 days of study and 50 original PDF fixtures
    When the schema is upgraded and the generated current profile is copied to an isolated new database
    Then accepted records retain their counts and content and restored PDF bytes match their recorded hashes
    And both SQLite integrity and foreign-key checks pass
    And intentionally excluded private/device caches are not restored

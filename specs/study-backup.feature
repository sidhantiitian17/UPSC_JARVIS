Feature: Private offline study backup
  This is local-only. A study snapshot can contain document paths, excerpts, answers and notes.
  The app never moves it to another service.

  Scenario: Snapshot the committed study state while the app still has a write open
    Given a synthetic study database with a failed gate and due review cards
    And an open transaction contains a change that has not committed
    When I create a backup at a new local ZIP path
    Then the backup contains a consistent committed snapshot
    And it contains neither credential files, source PDFs nor cleared transient AI records
    When I restore to a new local database and start the sidecar there
    Then its completed attempts and review cards are available
    And the source database and its ongoing transaction were not changed

  Scenario: Restore rejects incompatible or damaged input without writing partial state
    Given a backup with a bad digest, unexpected member, excessive size or incompatible schema
    When I request a restore
    Then no new destination database appears
    And no existing path is overwritten, including a live profile

  Scenario: Explicit exact schema 22 to schema 23 copy upgrade
    Given a verified schema 22 archive with objective evidence and source exposure records
    When the owner explicitly confirms the upgrade to version 23
    Then the isolated restored copy preserves all old evidence and creates an empty cycle-binding table
    And the original backup and live database remain unchanged

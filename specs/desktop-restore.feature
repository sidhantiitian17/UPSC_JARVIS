Feature: Restore a private study backup to a different new database
  The native owner dialog authorizes the exact selected ZIP and destination.
  The active study profile is never replaced or switched.

  Scenario: Owner confirms metadata and new path
    Given a known private study ZIP and an unused .db outside the active profile
    When the trusted native Open and Save dialogs select them
    And the native confirmation displays the declared schema, size and fingerprints
    Then successful restoration verifies the exact preview, digest, schema, integrity and references
    And only the new database is published
    And the active profile is unchanged

  Scenario: Cancel or preview changes
    Given the owner has selected a backup
    When the owner cancels or the archive changes after its preview
    Then no restored file is published

  Scenario: Existing or profile-bound destination
    Given a new database destination aliases the active profile or collides with a file or SQLite sidecar
    When restoration is requested
    Then it is refused without modifying the active profile or existing file

  Scenario: Generic renderer API
    When a renderer uses its ordinary local bearer without the native backup capability
    Then preview and restore are both refused

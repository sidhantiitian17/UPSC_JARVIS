Feature: Export a private study backup from desktop Settings
  The ZIP contains private study data, including answers and excerpts.
  Native confirmation and an explicit new local destination are required.
  Restore remains a separate CLI operation to a new database.

  Scenario: Cancel without side effects
    Given I choose Export private study backup
    When I cancel either the native confirmation or Save dialog
    Then the app starts no export and writes no destination

  Scenario: Only a native selection can authorize an export
    Given the renderer has its ordinary local API bridge
    When it requests the private backup endpoint without main's separate per-launch capability
    Then it cannot authorize a backup, even using a path or query variant
    When the owner confirms and selects a new ZIP path in the native dialog
    Then the existing snapshot service reads only the live study database
    And it creates the already filtered backup ZIP, returning a saved receipt rather than database bytes

  Scenario: A failed or conflicting export remains recoverable
    Given the destination already exists or the snapshot cannot be confirmed
    When I try to export
    Then no existing file is overwritten
    And the interface explains how to recover without claiming a successful backup

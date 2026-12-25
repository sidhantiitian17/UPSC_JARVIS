Feature: Full copy with PDFs and vault notes
  An unencrypted ZIP for a private local folder. The small database-only backup stays as it is.

  Scenario: Size is shown before anything is written
    When the owner opens the full copy choices
    Then the database, PDF and note sizes and counts are shown
    And PDFs that cannot be found are counted as left out
    And the native confirmation repeats the total before a location is chosen

  Scenario: Round trip
    Given a library PDF, vault notes in subfolders and a saved lecture list
    When a full copy is made and restored to a new database
    Then the PDFs, notes and lecture list are in a new "<name>-files" folder beside the database
    And each restored book opens from that folder
    And every file matches the digest in the manifest

  Scenario: Notes that cannot be restored on Windows, links and hidden folders
    When a full copy is planned
    Then they are left out, such notes are counted, and nothing outside the vault folder is read

  Scenario: A PDF whose bytes changed since it was added
    When a full copy is made
    Then it is left out and the result says so

  Scenario: Unsafe archive paths
    Given a full copy whose member is absolute, has "..", a backslash, a drive or stream colon,
      a reserved device name, a trailing dot or space, a link, or two names equal on Windows
    When it is previewed or restored
    Then it is refused and nothing is written outside or inside the chosen folder

  Scenario: Damaged, oversized or changed archive
    Given a member with other bytes, more bytes than declared, or a manifest changed after its preview
    When it is restored
    Then neither the new database nor its files folder appears

  Scenario: Not enough space, or the destination exists
    Then the copy or restore is refused before it starts and no existing file changes

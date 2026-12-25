Feature: Use a restored study database, and go back
  A restored database becomes a separate profile folder. No existing database is moved, renamed,
  overwritten or deleted, so going back only changes which folder is opened at the next start.

  Scenario: Switch with one confirmation and a restart
    Given a restore to a new database was validated
    When the owner chooses to use it and confirms once in the native dialog
    Then the database is checked again and copied into its own profile folder
    And the app restarts and opens the copy
    And the previous database file is byte for byte unchanged and listed as kept

  Scenario: Cancel
    When the owner cancels the native confirmation
    Then nothing is copied, recorded or restarted

  Scenario: Switch back
    Given the owner switched to a restored database
    When the owner chooses the previous database and confirms once
    Then the app restarts on it, including study done in it before the switch
    And the restored database is kept and listed too

  Scenario: The new database does not start
    Given a switch was confirmed
    When the engine cannot start with it, or its records cannot be read, or the app dies while trying
    Then the app opens the previous database by itself
    And the Privacy screen says that the switch did not work
    And no database was removed

  Scenario: The record of which database is in use cannot be read
    When the app starts
    Then it opens the original database, says so, and keeps the unreadable record as a file

  Scenario: Only a database made by Restore can be used
    Given a file that is damaged, has another schema, is a link, or holds excluded local state
    When the owner selects it
    Then it is refused and no profile folder appears

  Scenario: Device settings are not taken from the archive
    When the restored database opens
    Then vault folder, library folder, AI routes and consents must be chosen again
    And this PC's installed mods and downloaded official booklets are copied beside it

  Scenario: Lecture list follows the database
    Given a full copy with a lecture list
    When the owner switches to its restored database
    Then that list is shown, and the list in use before returns on switching back
    And a backup without a list leaves the current list as it is

Feature: refuse an incompatible migration history before changing a study database
  # The existing migrator validates the migration filenames but only reads the
  # maximum applied version. Branches may have different migrations at a version.
  Scenario: an older compatible database upgrades preserving study records
    Given a populated database with the exact migration history through version 8
    When the current code opens and migrates it
    Then the migrations are contiguous through the latest version
    And its existing study records and foreign keys remain intact
    And another migration run changes nothing
  Scenario Outline: incompatible recorded history is refused before change
    Given a database with <history>
    When the current code attempts migration
    Then migration raises an actionable incompatible-history error
    And the database schema, recorded history and study records are unchanged
    Examples:
      | history |
      | an unknown newer version |
      | a mismatched name at an applied version |
      | a missing applied version below the latest recorded version |
      | an invalid version zero |

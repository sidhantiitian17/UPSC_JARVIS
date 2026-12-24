Feature: Private PYQ notebook
  Scenario: Save a bookmarked revision and revisit its source without seeing an answer
    Given a local PYQ with an exact revision
    When I bookmark it with an optional owner note of up to 1000 characters
    Then the notebook lists it and opens the exact answer-free question and source metadata
    And nothing is sent to an AI service or copied into recall cards

  Scenario: Revised or missing questions do not carry notes forward
    Given a saved notebook entry
    When its source question changes or is deleted
    Then the entry shows identifying metadata only and cannot open as current
    And I can explicitly delete it without deleting the question

  Scenario: Stale windows cannot overwrite newer changes
    Given a notebook editor has an older revision or edit token
    When it saves or deletes using an old token
    Then the notebook refuses the change and asks me to reload

  Scenario: Local privacy and backup
    Given private notebook entries and existing schema 20 study records
    When the app upgrades or I make a complete local study backup
    Then existing records are preserved and the backup contains notebook entries
    And Study history deletion removes notebook entries but existing backups are not rewritten

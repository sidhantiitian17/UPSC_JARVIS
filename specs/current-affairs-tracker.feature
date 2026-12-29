Feature: Manually track saved current-affairs headlines
  The owner chooses the category; it is not a fact inferred from the heading.
  The app does not fetch articles, determine legal status or send reminders.

  Scenario: The owner tracks a saved source with a private note and date
    Given an existing headline in the offline digest
    When the owner explicitly chooses one of scheme, index, report, bill, or other
    Then the record retains its publisher link, title and date, labelled owner-categorized
    And the optional revisit date is only an in-app cue in IST

  Scenario: Edits and removal are explicit and stale requests cannot overwrite newer work
    Given the tracked headline has changed since the request was prepared
    Then do not overwrite or delete it, and do not create a record for an unsaved headline

  Scenario: Filtered records survive restart and privacy management clears just their own scope
    Given there are saved trackers, headlines, study links and reading notes
    When the owner removes a tracker
    Then the source headline and its other connections remain
    When current-affairs privacy data is explicitly deleted
    Then remaining tracker records and notes are cleared and their text was never returned by the privacy summary

  Scenario: Scheme, index and report entries are browsable as a table
    Given tracked headlines with owner-entered name, edition, reporting body, year, rank and value
    When the owner searches or sorts the tracker in the app
    Then matching rows are shown in a table with those columns, unknown fields stay unknown
    And searching and sorting happen locally without fetching or auto-populating any field

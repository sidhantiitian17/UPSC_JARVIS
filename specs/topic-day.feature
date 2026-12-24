Feature: Everyday topical time-budget calendar
  Scenario: Build a dated local study draft without changing commitments
    Given the owner chooses a calendar day, available minutes and known syllabus topics
    And overlapping mock appointments already exist
    When the owner previews the topic budget
    Then mock appointments reserve their union duration, review demand uses current eligible evidence only
    And subject and microtheme allocations and remaining minutes add to the exact owner budget
    And a historical planner commitment is neither altered nor silently replaced

  Scenario: Bound the evidence and avoid invented coverage
    Then unknown, duplicate or overlapping ancestor topic IDs are refused
    And unknown coverage and future due counts remain unknown
    And the draft creates no timed events, XP, score or planner commitment

  Scenario: Confirm an exact dated budget and retain it across restarts
    When the owner explicitly confirms the latest preview with its revision and digest
    Then a private confirmed schedule is stored for that date, separate from study credit
    And replacing or removing it requires explicit confirmation and current revision
    And an ordinary plan cannot overwrite it; study-history deletion rotates the revision

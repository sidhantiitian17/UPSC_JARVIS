Feature: Private external mock results (M15.5)
  A learner wants to bring scores from other practice sets into a separate local
  ledger, without counting imported scores toward verified study, XP or UPSC marks.

  Scenario: Preview an owner-supplied CSV before saving
    Given a CSV of at most 100 data rows and 65536 bytes
    And its headers are exactly date,title,score,max_score
    When I preview it
    Then I can review the dates, titles, exact scores and duplicate count
    And no database rows are written
    When I explicitly save the reviewed CSV
    Then normalized external practice records appear in Insights in date order
    And no source filename, raw file or AI request is saved

  Scenario: Reject an invalid or changed file atomically
    Given any malformed, over-limit or inconsistent row
    When I preview or save the CSV
    Then I see a safe actionable error without the raw row
    And no rows are written
    Given a valid preview
    When a different CSV is submitted with the prior preview token
    Then I must preview again and no rows are written

  Scenario: Reimport the same result without multiplying history
    Given an already-saved date, trimmed title, score and max score
    When I review and save the same normalized result again
    Then it is counted as an existing duplicate
    And the separate ledger remains unchanged

  Scenario: Control local retention
    Given saved external mock results
    Then the Privacy panel counts this category separately
    And the ordinary private backup contains those results
    When I explicitly delete only this category
    Then the current database no longer lists these results
    And source CSVs, existing backups and other study state are unchanged

  Scenario: A cleared ledger cannot be refilled by a stale preview
    Given I preview an owner CSV
    And I clear External mock results in Privacy before saving
    When the earlier preview is submitted
    Then the save is refused until I preview the file again
    And no deleted results reappear

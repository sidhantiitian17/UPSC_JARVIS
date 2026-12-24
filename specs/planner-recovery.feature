Feature: Optional one-day missed-plan recovery preview
  Scenario: Yesterday has an actual committed plan
    Given yesterday's committed study minutes and actual verified minutes
    When the owner enters remaining available minutes for today
    Then show the nonnegative difference and an ordinary plan
    And an optional bounded general recovery variant only if at least one minimum study block fits
    And preserve review and rest, never exceed remaining available time
    And show the unallocated deficit without inferring which subject was missed
    And neither preview changes a commitment, schedule, credit or history

  Scenario: Yesterday has no commitment
    Then the deficit is unknown, not zero

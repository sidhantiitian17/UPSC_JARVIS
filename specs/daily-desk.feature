Feature: Daily study desk
  Reading, recall and revision retain the single primary action.
  Additional workshop shortcuts reflect only locally saved work.

  Scenario: Resume a saved Mains draft and review an imported headline digest
    Given a saved Mains draft and owner-imported headlines
    When I open Today
    Then the actual draft's saved word count is shown without awarding progress
    And the newest saved publication date is labelled in IST, not as live or verified news
    And the shortcuts open the actual Mains and Current Affairs screens

  Scenario: Additional work loads independently
    Given one study workshop is loading or unavailable
    When Today loads the reading and revision dashboard
    Then the primary action does not change
    And an unavailable workshop is distinguishable from a genuinely empty workshop
    And I can retry just that workshop's local lookup

  Scenario: Previously verified minutes do not replace the next-study action
    Given verified minutes were recorded earlier in the week
    And no recall, revision or reading is queued
    When I open Today
    Then I retain the option to start studying as the only primary action

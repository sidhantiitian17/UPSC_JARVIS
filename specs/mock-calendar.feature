Feature: Private owner-entered mock/test calendar
  Scenario: Create, revise and remove a dated fixture
    Given an explicit local date, time and fixed UTC offset
    When the owner saves a mock or test event
    Then that planned event persists locally without creating a commitment, score or attendance
    And edits and deletes require the current calendar revision and explicit owner action
  Scenario: Protect calendar state
    Then duplicate titles at the same instant are rejected
    And invalid dates, offsets and oversized fields are rejected
    And study-history deletion rotates the calendar revision and prevents stale form resurrection

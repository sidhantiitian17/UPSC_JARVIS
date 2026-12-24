Feature: Explicit planned session start tracking
  Scenario: Duration plan has no start time
    Given a day has a committed duration plan but no explicit source and time
    When the owner inspects start delay
    Then it is unavailable, never calculated from the first session
  Scenario: Owner binds trusted actual session
    Given a future planned local start and exact document and chunk were confirmed against a plan revision
    When the owner explicitly links a recorded same-day session with the same source after scheduling
    Then actual start comes from the stored session and delay compares instants
    And no learning credit, XP or score changes
  Scenario: Stale source or plan
    Given the source content or plan changed
    Then the tracking record is unavailable and a stale link cannot succeed
  Scenario: Day and timezone
    Given the planned time has a wrong offset or invalid local date
    Then scheduling is refused
    And a past day with no explicitly linked session remains unconfirmed, not inferred missed

  Scenario: Owner sees matching recorded sessions
    Given an explicitly confirmed schedule
    When the owner refreshes start-delay tracking
    Then at most twenty exact matching saved sessions appear as selectable candidates
    And selecting one is explicit, never the first automatically

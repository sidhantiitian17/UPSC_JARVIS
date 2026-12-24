Feature: Read-only missed-day capacity reallocation
  Scenario: Owner allocates recorded planning gaps across several future days
    Given one to seven past device-local dates with exact saved generic or topical commitments
    And one to seven distinct next-week dates with owner-entered total minute capacity
    When I request a recovery draft
    Then recorded ended same-day focus seconds are counted once and rounded up to whole minutes
    And verified receipt time is separately described and never double-counted as elapsed exposure
    And the recorded planning gap is not a claim of missed study, topic completion or correctness
    And overlapping mock reservations count only their union within the device-local date
    And existing commitment minutes are reserved before optional recovery time
    And only at least 25-minute optional general re-study blocks fitting the remaining capacity are proposed
    And unknown capacities, conflicting authorities, ambiguous session dates and overbooked days never receive invented allocations
    And exact capacity sums, overbooking and outstanding recorded gaps are visible

  Scenario: No automatic plan mutation
    Given a draft and its current evidence fingerprint
    When inputs, commitments, receipt records or calendar evidence change
    Then a fresh preview is required
    And this endpoint cannot commit, finish, grant XP, reschedule or overwrite an existing plan
    And future reviewer approval must use the separate existing planner authority

  Scenario: A busy database does not freeze the local engine
    Given another request is holding the local database
    When a topic recovery request waits for it
    Then health checks and other requests are still answered

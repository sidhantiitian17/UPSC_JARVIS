Feature: Review queue (FSRS)
  Wrong answers come back at scheduled intervals. The queue is limited per day and mixes subjects.

  Scenario: A wrong gate answer creates or lapses a card
    Given a gate is finished
    Then every wrongly answered question has exactly one card scheduled by FSRS
    And correctly answered questions get no card
    And a question answered wrongly again lapses its existing card and logs an Again review

  Scenario: Rating a card reschedules it and logs the review
    Given a card
    When it is rated Again, Hard, Good or Easy (1 to 4)
    Then FSRS computes the next due date and the card state is updated
    And a review log row stores the rating, the scheduled days and the previous state
    And Again schedules sooner than Good

  Scenario: The queue respects the daily limit
    Given more cards are due than the daily limit
    Then the queue shows at most the remaining allowance for today
    And reviews already done today use up the allowance
    And the limit is configurable and defaults to 40

  Scenario: Subjects are interleaved
    Given due cards from several subjects
    Then no subject is shown more than twice in a row while others remain

  Scenario: Suspended cards and reported questions never appear
    Given a suspended card or a question reported as bad
    Then it is excluded from the queue

  Scenario: Today's review action remains available for due relearning at the distinct-card cap
    Given the distinct-card allowance is exhausted and an already-rated card is due again
    Then the dashboard exposes the authoritative eligible queue count independently of remaining slots
    And the Today action still opens Review, without crediting another distinct card

  Scenario: Delayed retrieval uses observed first responses, not self-rated history
    Given a current answer-first receipt and a preceding logged practice
    When the owner consumes that exact receipt in the scheduling transaction
    Then objective correctness and the actual answer timestamp are recorded atomically
    And the elapsed interval is measured at answer time, not rating time
    And legacy, preview-only, expired replacement, stale and duplicate responses never create objective evidence
    And served previews retain only non-authorizing per-generation exposure markers
    And overlapping 1-day and 7-day cohorts report correct and total observations, not exam accuracy

  Scenario: Insights shows the revision queue counts
    Given revision cards
    When the owner opens Insights
    Then the card shows cards due now, reviewed today against the daily limit, remaining today and the total

  Scenario: The revision queue counts are never invented
    Given no revision cards
    Then the card says there are no revision cards yet
    And an unreadable response is reported as unavailable instead of as zero

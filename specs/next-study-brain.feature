Feature: Aaj kya padhun — one small next-study list joined from existing signals
  # M1.4 direction drift + M1.5 reverse-tracking (static behind news)
  # + M2.7 source budget + M5.4 forgetting risk, weighted by exam date.
  # The weak-prerequisite graph is deliberately not built here; it exists
  # in Smriti-Sarthi. No AI output is treated as verified evidence.

  Scenario: Existing signals join into one short list with reasons and data
    Given direction-drift alerts with enough data, forgetting-risk groups,
      owner-linked current-affairs headlines whose static base is weak,
      and a topic carrying more than three accepted sources
    When the owner asks what to study today
    Then at most five suggestions come back, one per syllabus node
    And every suggestion carries a plain reason and the numbers behind it
    And exam-date proximity changes the ranking, with revision first in the last 60 days
    And reading the list changes nothing: no plan, card, link or setting is written

  Scenario: Thin or unverified evidence never invents a suggestion
    Given drift without enough data, headlines the owner never linked,
      and source suggestions the owner never accepted
    When the owner asks what to study today
    Then no suggestion is built from that evidence
    And the response says which signal had too little data instead of guessing

  Scenario: The planner never changes by itself
    Given a committed plan for today and a suggestion list
    When the owner approves some suggestions
    Then only the approval is recorded for that date
    And the committed plan is byte-for-byte unchanged
    And approving a suggestion that is no longer offered is refused as stale

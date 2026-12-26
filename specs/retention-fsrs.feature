Feature: Spaced repetition with FSRS
  As a UPSC aspirant
  I want wrong and important items to come back at the right time
  So that I retain facts until the exam

  Scenario: A wrong gate answer becomes a card
    Given I answered a gate question incorrectly
    When the gate result is saved
    Then a card exists for that question
    And its first due date is scheduled by FSRS

  Scenario: Review rating reschedules the card
    Given a card is due today
    When I rate it Again, Hard, Good or Easy
    Then FSRS computes a new due date
    And a review log entry is stored with the rating and the interval

  Scenario: Due queue respects a daily limit and interleaves subjects
    Given 80 cards are due and my daily limit is 40
    When I open the review queue
    Then at most 40 cards are shown
    And cards from different subjects are interleaved

  Scenario: Forgetting risk is visible per syllabus node
    Given cards linked to node "Eco.RBI.Liquidity" have low retrievability
    When I open Insights
    Then the node is listed under forgetting risk

  Scenario: Cards are mirrored to the Obsidian vault
    Given a vault folder is configured
    When a new card is created
    Then a markdown file with the question, answer, source and node exists in the vault
    And the vault file never contains API keys or tokens

  Scenario: Daily review allowance follows the actual local calendar date
    Given the device clock changes its UTC offset during the day
    When I review cards on either side of local midnight
    Then only distinct cards logged from that local midnight through the current instant use today's limit
    And DST fall-back does not erase earlier morning revisions
    And DST spring-forward does not count the previous evening

  Scenario: Future-dated scheduling receipts do not spend today's allowance
    Given a retained scheduling receipt timestamp occurs after the device's current time
    When I open the review queue
    Then that receipt does not reduce the current day's allowance
    And the receipt remains stored without modification

  Scenario: A queued card permits one rating per schedule generation
    Given one eligible card and its current queue-issued generation
    When two ratings use that same generation
    Then exactly one updates the schedule and review log
    And later eligible repetitions use a new generation
    And the UI cannot rate twice while a rating is pending

  Scenario: Malformed stored revision data does not strand the queue
    Given a due card whose stored FSRS state cannot be scheduled
    And another valid due card within today's limit
    When I open the review queue
    Then only the valid card is offered and it keeps today's allowance
    And a later wrong answer restarts the broken card instead of failing
    And timestamps written with a non-UTC offset count by their actual instant
    And a malformed daily-limit setting falls back to the default limit
    And personal-decay fitting abstains when history exceeds its scan limit

  Scenario: Reversible personal decay
    Given at least 1000 eligible delayed objective reviews on distinct cards with both outcomes
    When I request fitting on the earlier 70 percent
    Then only a lower Brier score than defaults on the later 30 percent enables personal decay
    And I can restore defaults for future reviews without rewriting due dates

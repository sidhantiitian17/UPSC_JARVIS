Feature: One answer book for every topic number
  The weak-foundation finder and the Day 1 / Day 30 comparison read the same answers.

  Scenario: Which answers count
    Given recall checks on tagged reading, reviewed cards, and practised PYQs with an accepted topic
    Then each scored answer counts for its topic with its time and whether it was right
    And skipped, unscored, expired, reported and unchecked answers do not count
    And an answer whose time cannot be read or lies in the future does not count

  Scenario: An older question mixed into a later check
    Given a question first asked for one topic comes back inside a check on another topic
    Then the later answer counts as a review of the first topic and not for the other one

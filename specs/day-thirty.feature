Feature: Day 1 and now, topic by topic
  Shows how the answers on a topic changed over a month. It reads answers, never hours studied.
  Read only: no AI, no stored state. It never speaks of marks, rank or mastery.

  Scenario: Which topic an answer belongs to
    Given scored answers on microthemes, topics and subjects
    Then each one counts for the nearest topic above it, else its subject, else itself

  Scenario: The two windows of one kind of question
    Given the first answer of one kind on a topic was on local day 1
    Then the start is day 1 to day 7, or longer until it holds 5 different questions
    And the last 14 local days are "now"
    And the comparison opens after 30 days, once "now" no longer reaches back into the start
    And a kind of question begun later has its own day 1

  Scenario: The comparison is not open yet
    Given the start holds 5 different questions but the comparison has not opened
    Then the topic is waiting, with its day number and the date it opens

  Scenario: No start yet
    Given fewer than 5 different questions of any kind so far
    Then the topic says how many more questions give it a start, however long ago the first one was

  Scenario: Like is compared with like
    Given recall checks, reviews and past questions on one topic
    Then the three kinds are never added together
    And a kind is compared only with 5 or more different questions on both sides
    And the topic's headline is past questions, else reviews, else recall checks

  Scenario: Repeating one question does not inflate a side
    Given a question answered several times inside a window
    Then it counts once: its first answer at the start, its latest under now
    And the result says how many of the recent questions had been answered before in that topic

  Scenario Outline: The verdict is honest about chance
    Given a comparable kind with <then> right then and <now> right now
    Then the verdict is <verdict>
    Examples:
      | then | now | verdict |
      | 3 of 9 | 8 of 10 | better |
      | 8 of 10 | 3 of 9 | lower |
      | 3 of 6 | 4 of 6 | too close to call |

  Scenario: A lower topic gets a next step, not blame
    Given a topic whose headline is lower
    Then it says that forgetting is normal and suggests a short revision

  Scenario: The comparison is open but the last days are thin
    Then the topic names exactly what is missing, such as "2 of 5 different review questions in the last 14 days"

  Scenario: What comes first
    Then better and lower topics come first, largest change first
    And then too close to call, then waiting by opening date, then thin
    And the counts of all five are shown

  Scenario: The Insights panel
    When I press Compare my topics
    Then each compared topic shows both counts as text and as two bars, with the kind named in plain words
    And other comparable kinds open under it
    And waiting and thin topics are short lists
    And with no answers yet it explains how the comparison starts

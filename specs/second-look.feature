# WU-P01-850 and 851. The owner chose both on Dec 26, 2026.
Feature: A second look at sure mistakes and at a mock

  Scenario: Sure but wrong comes back
    Given the owner marked 90 or 100 percent sure on a past question and the answer was wrong
    When a later day comes and at least three such questions wait
    Then one suggestion offers them before the study begins, at most once a day
    And a question leaves the list once a later attempt is right, and rests for the day of a new attempt
    And the list shows only the questions, never the old choice, the answer or a score

  Scenario: The hour after a mock
    Given a mini-mock or a full paper finished today or yesterday in the app
    Then one suggestion names up to three topics where answers went wrong, once for that mock
    And the panel lists those questions by topic and opens the book where the topic was left
    And it shows no marks, no percentage and no comparison
    And a mock without wrong answers, or one whose result was withdrawn, says nothing

  Scenario: Changed questions
    Then a question that was changed, withdrawn or reported since is left out of both

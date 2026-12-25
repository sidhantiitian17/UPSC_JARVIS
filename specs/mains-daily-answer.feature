Feature: One Mains answer a day
  Writing counts, not the score. The habit gives no XP and predicts no marks.

  Scenario: Today's question
    Given the bank holds questions that were not answered yet
    When the owner opens Mains Studio
    Then one question is suggested for the day, with the 7 minute timer for 10 marks or 11 minutes for 15
    And a question on a recently studied topic comes first, then official ones, then the owner's own
    And it stays the same all day, also after a restart, unless the owner asks for another one

  Scenario: Nothing left in the bank
    Given every bank question was answered or passed over
    When a topic was studied
    Then a template question on that topic is suggested and marked as generated
    And without any studied topic the app says how to get a first question

  Scenario: Start it
    When the owner starts today's question
    Then a normal timed attempt opens with that exact text
    And a suggestion that changed meanwhile is refused instead of starting another question
    And a running draft is resumed, never replaced

  Scenario: The habit count
    Given answers submitted on this and earlier days
    Then the app shows today's state, the days in a row, the best run and the last seven days
    And several answers on one day count as one day
    And a day that is not over yet does not break the run
    And deleting Mains practice clears the count

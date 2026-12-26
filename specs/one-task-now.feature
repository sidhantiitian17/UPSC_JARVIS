# WU-P01-840 and 841. The owner chose both on Dec 26, 2026.
Feature: One thing now, and coming back without guilt

  Scenario: One thing to do now
    Given today has a plan and nothing is studied yet, or a break has just ended
    Then the assistant names one block of the plan, says why, and opens the page where that topic was left
    And without a plan it uses the topics close to being forgotten, short of time, or in the news
    And "give me another" shows the next choice and does not count as a new suggestion
    And blocks that today's verified minutes already cover are not named again

  Scenario: One prompt, not three
    Given one thing was named today
    Then the general "review cards are ready" suggestion does not follow it

  Scenario: Coming back after some days
    Given at least one full day passed without study
    When the owner opens the app
    Then one kind line offers 25 minutes or a light day, once for that break
    And it names no missed hours or days, and no full-day plan is suggested on that day
    And planned rest days and a light day already chosen are not a break

  Scenario: Nothing is done without a tap
    Then a light day starts only when the owner taps it, also with "act for me"

  Scenario: The screen stays quiet in a focus block
    Then a suggestion that is still up is hidden while a focus block runs

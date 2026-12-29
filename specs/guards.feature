Feature: Sleep guard, burnout guard and bad-day mode
  The app protects the owner's sleep and energy. It nudges and explains; it never locks or shames.

  Scenario: The sleep window may cross midnight
    Given a sleep window from 23:30 to 05:30
    Then 23:45 and 02:00 are inside it and 05:30 and 12:00 are not

  Scenario: The sleep guard reports when it is active
    When the owner opens Today inside the sleep window
    Then the guard status is active and says how long until the window ends
    And the guard can be turned off in Settings

  Scenario: A 12-hour day raises a burnout warning
    Given focused time today of 12 hours or more
    Then the burnout warning is on
    And five days in a row of 9 hours or more raises a heavy-stretch notice

  Scenario: Bad-day mode keeps the streak with a smaller goal
    When the owner switches bad-day mode on for today
    Then today's goal becomes the bad-day goal and the streak can be kept with it
    And switching it off restores the normal goal
    And it can only be changed for today

  Scenario: Guard messages are supportive
    Then no guard text contains shaming words

  Scenario: A bad day needs one focus block and a few review cards
    Given bad-day mode is switched on while review cards are due
    Then the day keeps the streak only with the bad-day focus block and 10 reviewed cards
    And when fewer than 10 cards are due, all of them are needed instead
    And bad days recorded before this rule keep counting as they did

  Scenario: A late-night warning appears around a study session
    Given the sleep window is active
    Then a warning shows before a session starts and while a focus block is running

  Scenario: A heavy stretch suggests a rest day tomorrow
    Given five days in a row of 9 hours or more, or a 12-hour day today
    Then a rest day is suggested for tomorrow with a supportive reason
    And no rest day is suggested on an ordinary day

  Scenario: The owner acknowledges the rest-day suggestion
    Given a rest day is suggested for tomorrow
    When the owner acknowledges it
    Then tomorrow is recorded as a rest day and acknowledging again changes nothing
    And acknowledging with no suggestion is refused

  Scenario: A rest day never becomes catch-up work
    Given yesterday was an acknowledged rest day with a committed plan
    Then yesterday does not count as missed and no catch-up gate is due
    And a plan built on an acknowledged rest day adds no catch-up block

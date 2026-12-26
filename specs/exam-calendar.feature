# WU-P01-830. The owner chose this on Dec 26, 2026; the form for Prelims 2027 opens on January 13, 2027.
Feature: Exam calendar companion

  Scenario: The owner confirms the dates first
    Given UPSC's own calendar names the form dates, Prelims and Mains
    Then the app shows them as a suggestion with their source and the day UPSC published them
    And no reminder uses a date before the owner confirms or corrects it
    And the assistant asks for that at most three times, a week apart
    And the planner's exam date changes only when the owner ticks that

  Scenario: The form is not missed
    Given the owner confirmed the dates
    When the form opens, has a week left, has three days left, or closes today
    Then one suggestion says so with the last date
    And it stops once the owner says that the form is filled, which can be undone
    And dismissing it three times does not silence it, but Settings can

  Scenario: Around the exam
    Then the day before Prelims it says what to keep ready
    And on Prelims day and during Mains no suggestion appears at all
    And after Prelims it offers once to count down to Mains, and changes nothing without a tap

  Scenario: No AI is needed and the app fills no form

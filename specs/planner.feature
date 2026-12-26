Feature: Daily planner and commitment contract
  The owner says how many hours are free; the app proposes an hour-wise plan from weak areas and due cards.
  A committed plan that was missed turns into a short catch-up block the next day, never a penalty.

  Scenario: The plan fits the free hours
    Given N free hours
    Then the planned minutes never exceed N hours
    And every study block is long enough to be useful

  Scenario: Due cards get a review block
    Given cards are due
    Then the plan starts with a review block sized to the number of cards, at most a quarter of the time

  Scenario: Weak areas get the study blocks
    Given recall history per subject
    Then study blocks go to the subjects with the lowest recall first
    And with no history, Prelims starter subjects are used

  Scenario: A long day is spread over subjects
    Given a day with room for many study blocks
    Then subjects that overlap, such as Prelims polity and Mains polity, share one turn
    And no subject takes more than about a third of the study blocks

  Scenario: A weak subject the owner states is honoured
    Given the owner names a weak subject on the plan card or to the agent
    Then the first study block and the most study blocks go to it
    And the committed plan is the one that was previewed for that subject
    And a subject outside the syllabus is refused

  Scenario: Breaks follow long focus blocks
    Then a break of the configured length follows each focus block when time allows

  Scenario: Invalid free hours are refused
    Given free hours below 1 or above 16
    Then the request is refused

  Scenario: A committed plan is remembered for the day
    When the owner commits a plan
    Then it is stored for today and returned by the status endpoint

  Scenario: A missed commitment becomes a catch-up block
    Given yesterday's committed study minutes and fewer than 70 percent of them verified
    Then today's plan starts with a catch-up block and the status says so
    And meeting the commitment gives no catch-up block

  Scenario: Preview an exam horizon without committing anything
    Given an owner-entered future exam date, available weekdays, and hours per available day
    When the owner explicitly previews the horizon
    Then today is included and the exam date excluded from capacity
    And the final 60 calendar days are distinguished from earlier dates
    And only actual current review and verified coverage metrics are shown
    And today's existing daily plan is previewed only if today is available
    And no draft commitment, rank, mastery prediction or external calendar is produced
  Scenario: Refresh a changing horizon
    Given a previously previewed horizon and a missed day or changed queue
    When the owner explicitly previews again on a later date
    Then remaining capacity and current evidence are recalculated
    And previous commitments remain unchanged

  Scenario: Commit the exact plan the owner previewed
    Given the owner has previewed a specific dated daily plan
    When the available hours, evidence, or local date changes before committing
    Then a stale preview cannot commit a different plan
    And a new preview is required
    And previous commitments remain intact

  Scenario: Recommitting an identical current plan is a no-op
    Given today's stored plan and a fresh matching preview
    When the same preview is committed twice
    Then both return the same commitment
    And no duplicate database write occurs
    And stale or competing different previews still require a new preview

  Scenario: Untagged sessions never become a subject
    Given answered recall sessions that have no syllabus tag
    When a plan is built
    Then no study block names an "unknown" subject

  Scenario: Untouched subjects still get a turn
    Given three or more subjects already have recall history
    And another subject has none
    When a plan with room for two study blocks is built
    Then the first block is still the weakest area
    And one block goes to a subject not studied yet
  Scenario: A short timer focus still plans useful study blocks
    Given the timer focus setting is below 25 minutes
    When a daily plan is built
    Then every study block is at least 25 minutes
    And the planned minutes never exceed the free time

  Scenario: Non-finite or non-numeric free hours are refused
    Given free hours sent as NaN, Infinity, a boolean, or a string
    Then the request is refused with a validation error, never a server error

  Scenario: An unreadable saved plan does not crash the planner
    Given a saved daily plan or focus setting that cannot be read or has the wrong shape
    When the planner status or a new plan is requested
    Then it is treated as no commitment and the request still succeeds

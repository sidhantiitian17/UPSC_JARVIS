Feature: Weekly review, topic recalls and a finish date from real speed
  One weekly page says what went well, what did not and what to do next week.
  Every number comes from the study records on this computer. Nothing here is a mark, a rank or proof of mastery.

  Scenario: A passed recall check starts four recalls for its topic
    Given a recall check passed for a topic, or for a micro-theme inside that topic
    Then the topic's recalls R1 to R4 fall due 1, 3, 7 and 14 days after the recall before them
    And a recall is done when a check on that topic passes on or after its due day
    And it is also done when enough of the topic's cards are rated that day and most are not Again
    And an early check, a failed check, a skipped check or one easy card does not complete it

  Scenario: Topic recalls that are due reach the daily plan
    Given topic recalls are due today
    When I preview today's plan
    Then up to three recalls, oldest first, get a short revision block within a quarter of my free time
    And a short day of an hour or more still gets one
    And each block names the topic, the recall and how long it has been due
    And with no recall due the plan has no such block

  Scenario: The finish date comes from real speed, as a range
    Given topics with a page target and at least two weeks of verified study on five or more days
    Then the review shows the pages left, the pages verified a week and a likely range of finish dates
    And pages read again count once and pages above a target do not count
    And a slow spell with no progress leaves the later end of the range open

  Scenario: No finish date without enough evidence
    Given less than two weeks of verified study, too few study days, or no page targets
    Then no date is shown and the review says what is missing

  Scenario: The week in facts
    Given study records of the last seven local days and the seven before them
    When I open the weekly review
    Then it lists what went well and what did not, each with numbers from those records
    And records outside the window do not change them
    And an empty week says so kindly instead of listing failures

  Scenario: Next week's plan can be accepted
    Given the weekly review proposes seven days from tomorrow, sized by my real study time
    When I accept exactly the plan I saw
    Then the daily plan of each of those days puts its focus topics after the exam plan
    And nothing is committed for a day until I commit that day's plan
    And a plan whose evidence changed since I saw it is refused and shown again
    And I can remove an accepted plan
    And deleting study history deletes it

  Scenario: AI may reword the week but not change it
    Given study AI is available and I ask for a reworded summary
    Then only the listed facts are sent
    And a sentence is shown only when it has all numbers of its fact, in the same order and with the same units, or none
    And a sentence that adds or drops a "not", or turns a fact into its opposite, is refused
    And number words, marks, scores and ranks are refused
    And the checked facts stay visible

  Scenario: With AI off the review is complete
    Given study AI is off
    When I open the weekly review or ask for a reworded summary
    Then nothing is sent and every fact, the finish date and the plan are still there

Feature: Study log and session quality
  The owner sees every study session and how good it was, from recorded facts only.

  Scenario: Pauses and idle time are recorded with the end bookmark
    Given a focus block that I paused once and that paused itself while I was away
    When I set the end bookmark
    Then the number and length of my own pauses and of the idle pauses are saved
    And a pause that is still open counts up to the end bookmark
    And the time the app was closed during a block counts as an idle pause

  Scenario: Wrong pause times never strand a session
    Given a timer reports more pause time than the session lasted
    When I set the end bookmark
    Then the session is saved
    And pause times are cut to the time that was not focused

  Scenario: The quality score shows its formula
    Given a session with recorded pauses
    Then its quality is 100 times focused time over elapsed time, minus 5 for each pause, at most 20 off
    And it stays between 0 and 100
    And the numbers used and the formula are shown with it
    And a session shorter than one minute has no score

  Scenario: Old sessions are not guessed
    Given a session that ended before pauses were recorded, or without the focus timer
    Then its quality and pauses show "not recorded"

  Scenario: Every session is listed, newest first
    Given more sessions than fit on one page
    When I open the study log
    Then each row shows date, book, pages, topics, minutes and result
    And I can move between pages and see how many sessions there are

  Scenario: The log can be filtered
    When I choose a book, topic, result or date range
    Then only matching sessions are listed and counted
    And dates mean days on this computer's clock

  Scenario: The log can be saved as CSV
    Given a filter is set
    When I export the log
    Then the file holds every matching session, not only the visible page
    And a book title cannot run as a spreadsheet formula

  Scenario: A session can be retagged
    Given a finished session with wrong topics
    When I choose other syllabus topics for it
    Then the session shows only the topics I chose
    And I am told that its progress moves with the topics
    And a running or cancelled session cannot be retagged

  Scenario: Deleting study history removes pauses and quality
    When I delete study history
    Then the recorded pauses are gone too

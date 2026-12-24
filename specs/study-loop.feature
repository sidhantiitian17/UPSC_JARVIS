Feature: Study Loop — bookmark a reading range, focus, then pass a recall gate
  As a UPSC aspirant
  I want the app to verify that what I just read is retained
  So that my progress bar reflects real learning, not just time spent

  Background:
    Given a PDF "Laxmikanth.pdf" is in the library with 700 pages
    And the syllabus tree contains node "Polity.Parliament.MoneyBill"
    And the focus timer is set to 50 minutes

  Scenario: Record a reading range with start and end bookmarks
    Given I open "Laxmikanth.pdf" at page 140
    When I set a start bookmark at page 140 paragraph 2
    And I read until page 152 paragraph 4
    And I set an end bookmark
    Then a study session is saved with start (140, p2) and end (152, p4)
    And the session is tagged with at least one syllabus node
    And the session stores date, focused seconds and book name

  Scenario: The reader locks when the focus timer ends
    Given a study session is running with 1 second left
    When the timer reaches zero
    Then the PDF reader is locked
    And the recall gate opens

  Scenario: Gate questions are grounded in the range I read
    Given a finished session for pages 140 to 152
    When the recall gate generates questions
    Then the number of questions is between 10 and 30
    And every question has a source chunk id inside pages 140 to 152
    And every question has a verbatim source quote
    And questions that fail validation are discarded

  Scenario: Gate pass advances honest coverage
    Given the gate has 20 questions
    When I answer 15 correctly
    Then the retention score is 75 percent
    And coverage for the tagged syllabus nodes increases
    And I earn XP proportional to verified retained minutes

  Scenario: Gate fail triggers targeted restudy advice
    Given the gate has 20 questions
    When I answer 8 correctly
    Then coverage does not increase
    And the app shows restudy advice with book name, page and paragraph
    And each wrong answer is added to the spaced repetition queue

  Scenario: Emergency skip has a cost
    Given I am at the recall gate
    When I choose emergency skip
    Then no coverage is awarded
    And tomorrow's gate has double the number of questions

  Scenario: Confidence tagging is captured
    Given I am answering a gate question
    When I tag it Green, Amber or Red
    Then the tag is stored with the attempt
    And my calibration chart can compare tag to accuracy

  Scenario: Bad generated question can be reported
    Given a question looks wrong
    When I click Report bad question
    Then the question is excluded from future gates
    And the report is stored for the evaluation harness

  Scenario: Resuming today's pending gate uses the source book
    Given Today's next block points to another document
    And the local service returns a pending gate for a different document
    When I choose Finish recall gate and then open a page for restudy
    Then the reader request points to the pending session's document and restudy page

  Scenario: Today reflects a completed gate without requiring navigation
    Given Today is open with a pending gate
    When I finish that gate and close its result
    Then Today reloads the dashboard and shows the current revision queue

  Scenario: Restudy can open another page in the book already open
    Given the reader is already displaying a book
    When I follow a restudy request to another page of that same book
    Then the requested page is displayed
    And the one-time request does not reopen the reader after I go back to the library

  Scenario: A pending gate can be refreshed or retried when the local service changes
    Given Today displays a pending gate
    When fetching the pending session fails
    Then an actionable error is shown and I can retry the request
    When the local service no longer has a pending gate
    Then Today refreshes rather than opening a stale gate

  Scenario: A missed interleaved question opens its own source
    Given the recall gate includes questions from this session and an earlier book
    And both books have a paragraph at the same page and position
    When I miss questions from both books and finish the gate
    Then the score and coverage still reflect only the questions I retained
    And each restudy item identifies the exact source book, page and paragraph
    And the reader opens the book indicated by the selected restudy item
    And the vault mirror keeps both source citations

  Scenario: A historical answer with no source cannot open the session book by guess
    Given the recorded source of a missed question is no longer available
    When I see the failed result
    Then the score is preserved
    And the app says source pages are unavailable instead of linking to a guessed page

  Scenario: A dashboard that is loading or unavailable is not an empty day
    Given the local service has a pending gate
    When Today is still waiting for the dashboard response
    Then Today shows that it is loading, without a "No reading or revision queued" message
    When the dashboard request fails
    Then Today offers a retry without claiming the day has no plan
    When the retry finds the pending gate
    Then I can finish it and open the exact restudy source

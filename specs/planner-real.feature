Feature: A daily plan that says when, follows the exam plan and follows through
  Clock times, a saved backward plan, a real last-60-days mode and a catch-up gate.
  Everything is local rules and arithmetic on recorded evidence; no AI and no predicted result.

  Scenario: Blocks get clock times inside the owner's study windows
    Given the owner saved study windows for today
    When a daily plan is previewed
    Then every block, breaks included, has a start and an end time inside a window
    And no two blocks overlap
    And no block starts in the past or crosses a booked mock

  Scenario: Without study windows the plan keeps durations only
    Given no study windows are saved
    When a daily plan is previewed
    Then no clock time is invented

  Scenario: Impossible windows are refused
    Given windows that overlap on a weekday, or end before they start
    When the owner saves them
    Then nothing is stored and the reason is shown

  Scenario: A timed preview can be committed for a few minutes
    Given a timed preview made a moment ago
    When the owner commits it within 15 minutes
    Then exactly the previewed times are stored
    And after 15 minutes a new preview is required

  Scenario: Save, revise and withdraw the backward plan
    Given a current backward plan preview
    When the owner saves exactly that preview
    Then it survives a restart and can be loaded for revision
    And replacing or withdrawing it needs the current revision
    And committed daily plans stay unchanged

  Scenario: The saved backward plan feeds the daily plan
    Given a saved backward plan with minutes for today
    When a daily plan is previewed
    Then those topics are the first study blocks, up to their allotted minutes
    And topics whose syllabus entry changed are left out with a note to revise the plan

  Scenario: Minutes can start from page targets and real reading speed
    Given a reviewed microtheme with a page target
    And at least three source-checked reading sessions covering ten pages
    When the owner asks for suggested minutes
    Then remaining pages are multiplied by the measured minutes per page
    And with less evidence, or no page target, no number is suggested

  Scenario: The last 60 days have revision and tests only
    Given the exam date in Settings is 1 to 60 days away
    When a daily plan is previewed
    Then it has review, revision, test, catch-up and break blocks and no new study block
    And the owner can choose a normal plan for today only

  Scenario: A missed commitment creates a catch-up gate
    Given yesterday's commitment was missed
    When the owner starts the catch-up gate from the plan
    Then it asks for up to five recall cards that are ready
    And with no cards ready it asks for one source-checked recall gate
    And it is recorded as done only from answers saved after it was started
    And a done gate is no longer in today's plan

  Scenario: A confirmed topic-calendar day is that day's commitment
    Given the owner confirmed topics for a date
    Then that date's status shows those topics as the commitment
    And a missed topic day creates the catch-up gate on the next day

  Scenario: The evening intention is used
    Given an intention saved last evening for today
    When a daily plan is previewed
    Then the first study block is the intended subject and says why

  Scenario: Deleting study history
    When the owner deletes study history
    Then the saved backward plan and catch-up records are removed
    And committed daily plans and study windows stay

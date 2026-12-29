Feature: Read a saved current-affairs digest in an optional 35-minute local window
  The timer does not measure reading or earn rewards. No page is fetched automatically.
  Each reading item is still only an owner-supplied headline, date and publisher link.

  Scenario: The same reading window resumes after restart
    Given the owner chooses a saved IST digest scope with at least one headline
    When they start a 35-minute reading window
    Then the app freezes the selected headline list with its publisher and publication date
    And restarting or importing another snapshot does not reset the original deadline or change the list

  Scenario: Review and notes are explicit and never grades
    Given a reading window exists
    When the owner marks one scoped item reviewed or saves an optional private note
    Then only that item changes, and a stale or outside-scope request is refused
    And expiry or finishing does not mark any item as read or count toward rewards

  Scenario: Privacy deletion removes the reading window and notes
    Given headlines, links and an optional in-session private note are saved
    Then the Current Affairs count includes the session and its local review record without revealing its text
    And explicit Current Affairs deletion clears its headlines, links and notes, not unrelated data

  Scenario: Newspaper mode is fifteen useful stories, then a hard stop
    Given more than fifteen saved headlines for the chosen digest
    When the owner starts the 35-minute newspaper window
    Then at most fifteen relevance-2-or-better stories are frozen, each with its reason and snapshot
    And when the deadline passes the list freezes: no new items and no further review marks
    And reviewed and skipped counts stay visible until the owner starts a new window

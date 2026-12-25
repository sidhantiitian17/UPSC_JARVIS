Feature: A private topic question bank for timed Mains practice
  Entries are user-authored or manually supplied with their permission.
  Nothing in this bank is an official or independently verified question.

  Scenario: Save, filter, and practise a specific saved revision
    Given the owner saved a Mains practice question with a topic and 10 or 15 mark format
    When they filter by topic and start timed practice from that exact question revision
    Then the existing timer and rubric are used with an immutable snapshot of the prompt and provenance
    And a second draft cannot be started
    And editing or deleting the bank entry does not change a previously saved attempt

  Scenario: Stale mutations and unconfirmed deletion leave bank and attempt unchanged
    Given a newer revision of the selected question exists
    When an older question revision is edited, deleted or used to start practice
    Then it is refused without changing the entry or creating an attempt
    And no supplied question can be saved without confirming permission to use it privately

  Scenario: Bulk deletion explicitly affects only the bank
    Given the bank holds private question text and the owner already started practice from it
    When the owner opens Privacy
    Then they can see how many bank entries are stored without seeing their text
    And after confirmed bank deletion and restart the bank is empty
    But the separately deletable practice attempt and rubric are preserved

  Scenario: Paper, year, marks and word limit on a bank question
    Given a bank question may name its Mains paper, year and printed word limit
    When the owner filters by topic, paper, year, marks or origin
    Then only matching questions are listed and the pages neither skip nor repeat one
    And a syllabus topic can be found by its title as well as its id
    And an attempt keeps its own copy of these details after the question is edited or removed

  Scenario: The origin of a question cannot be edited away
    Given a question came from an official paper or was generated
    When the owner edits its text, topic, marks or details
    Then it stays marked with the same origin, and an official one keeps its URL, file hash and number
    And the owner cannot save a hand-written question as official or generated

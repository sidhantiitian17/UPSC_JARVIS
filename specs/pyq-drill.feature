Feature: One-question nine-minute PYQ drill
  The owner practises one local question for up to 2 minutes, analyses it for up to 5,
  and writes a private note for up to 2. This is not an official score or multi-question mock.

  Scenario: Start or resume the existing solve window
    Given a readable Prelims GS-I question
    When the owner starts a drill twice or reopens the app
    Then the same prompt and original solve deadline are returned without an answer key
    And an existing unfinished practice attempt is not restarted

  Scenario: Analyse and take notes without extending the deadline
    When the owner finishes the solve attempt or its deadline passes
    Then the immutable practice verdict opens analysis for at most five minutes
    And continuing to notes opens at most two minutes for a private local note
    And a late reopen or save never extends a stage

  Scenario: Notes remain private study history
    When the owner saves a note during the notes stage
    Then retries return the original note without extra rewards, grading or review cards
    And deleting Study history removes the drill and its note

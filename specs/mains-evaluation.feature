Feature: Feedback on a written Mains answer or essay
  Code checks always run on this PC. AI is optional: it rates the owner's rubric in independent passes and
  comments on exact words of the answer. Nothing here is a UPSC mark, and a model never edits the answer.

  # Without AI
  Scenario: Code checks need no AI
    Given a submitted practice answer
    When the owner opens it
    Then it shows checks on directive, introduction, body, conclusion, language, facts, diagram and word limit
    And the word count is counted by code and names the sentence where the limit was passed
    And directive words such as "critically examine" are matched to what the answer contains
    And sentences with years, figures, Articles or named reports are listed for the owner to verify
    And each check about existing text quotes that text
    And nothing is sent to an AI

  Scenario: A Hindi-medium answer is checked in Hindi, not against English words
    Given a submitted answer written in Hindi against an English question
    When the owner opens it
    Then no check faults it for not reusing the English words of the question
    And a Hindi closing, a cited Article or figure, and a mentioned diagram are recognised as such

  Scenario: AI is off
    Given study AI is off, offline or has no usable model
    When the owner asks for AI feedback
    Then the code checks stay and the reason why there is no AI feedback is shown
    And nothing is sent while AI is off or offline
    And no score is shown

  Scenario: A draft is not checked
    Given an answer that is still being written against the timer
    When feedback is requested
    Then it is refused until the answer is submitted

  # With AI
  Scenario: The practice score is a range from independent passes
    Given a model that rates the six rubric criteria
    When the owner asks for AI feedback
    Then the rubric is rated in three separate requests that do not see each other's ratings
    And the lowest, median and highest result are shown as a "practice score"
    And the owner's saved rubric weights and late deduction are applied by code
    And with fewer than two usable passes there is no score

  Scenario: Every AI remark quotes the answer
    Given the model returns remarks
    Then a remark is kept only when its quote is exactly in the answer
    And a remark that states marks is dropped
    And an introduction or conclusion remark about words elsewhere in the answer is filed under body

  Scenario: Doubtful facts are flagged, never declared wrong
    Given the model doubts a statement or calls it wrong
    Then the statement is quoted with a fixed request to check it against a reliable source
    And the model's own claim about the right fact is not shown

  Scenario: A long answer is read in full
    Given an answer longer than one request can hold
    Then it is split without losing a character and every part is sent in every pass
    And the parts count towards the score by their length
    And if a part could not be read the owner is told

  Scenario: Results are kept
    When the feedback finishes
    Then it is still there after the answer is opened again
    And deleting the attempt, Mains practice or the saved checks removes it
    And work that a restart cut short says so and can be started again

  # Essays
  Scenario: The same feedback for a whole essay
    Given the owner pastes an essay and its topic, or picks one from a finished essay paper
    When it is checked
    Then the same checks run with the 1,000 to 1,200 word range of an essay
    And the essay and its result are kept on this PC until the owner deletes them

  # Prompt quality
  Scenario: Golden cases guard the remark prompt
    Given golden cases for an answer and for an essay
    When the eval harness replays them
    Then an invented quote, stated marks, a fact called wrong and praise alone each fail with the reason

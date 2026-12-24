Feature: Private text-only Interview Room
  The aspirant rehearses with original written questions, without recording or scoring.

  Scenario: Enter the practice room through the app navigation
    Given the aspirant is on Today
    When they open Interview
    Then they can prepare a session without consenting to microphone or camera access
    And they can read optional setup reminders without turning on any device

  Scenario: Prepare useful prompts with or without private topics
    Given the aspirant may optionally enter home, education, hobby and service topics
    When they choose a panel style and start text practice
    Then the first relevant unused topic informs an original prompt
    And the prompt is not represented as an official question or a prediction
    And an empty profile gives a useful general prompt

  Scenario: Move between rehearsal questions
    Given the aspirant has typed an answer
    When they explicitly advance to the next question
    Then the old draft is cleared
    And the next distinct question and its associated topic are announced

  Scenario: Discard private rehearsal data
    Given the aspirant enters topics and drafts an answer
    When they end the session or leave Interview
    Then reopening Interview has a blank form and no answer
    And no profile or answers are written to storage or sent to a service

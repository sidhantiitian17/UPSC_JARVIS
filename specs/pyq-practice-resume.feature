Feature: Recover an unfinished timed practice question
  An open attempt keeps its original prompt and deadline, even after the app is reopened.

  Scenario: Resume rather than restart an existing attempt
    Given an unfinished attempt for a Prelims GS-I question
    When the owner starts practice for the same question again
    Then the same attempt and deadline are returned with no key
    And its intent is labelled as resumed

  Scenario: Explicitly close an expired or outdated attempt
    Given the open attempt has expired or its question was edited
    When the owner resumes the attempt
    Then the app shows its original prompt without resetting the timer
    And a new attempt is available only after the previous attempt is finished unscored

# WU-P01-820 to 822. The owner asked for these on Dec 26, 2026 after a test of the assistant on a PC.
Feature: Suggestions that arrive, in the owner's language, and never too many

  Scenario: The break suggestion is not lost
    Given suggestions are on and a focus block has just ended
    When the assistant is busy with the owner's own request at that moment
    Then the break suggestion still arrives, now or at the next minute check
    And each focus block gets one break suggestion, also two blocks in one hour
    And a block that ended more than 15 minutes ago gets none
    And break suggestions do not use up the daily number
    And no other suggestion pushes the break away, also when the app opens at that moment
    And an unanswered suggestion stays half an hour before another takes its place

  Scenario: No waiting for a silent AI
    Given the first suggestion of the day may carry an AI tip
    When a suggestion is due
    Then the suggestion is shown at once from fixed rules
    And the tip is asked for separately and joins the card only if it is still on screen
    And the tip is still at most one request a day, with the same consent

  Scenario: The owner chooses how many
    Then at most three suggestions appear in a day, and the owner can choose one to ten
    When the owner dismisses the same kind of suggestion three times in a row
    Then that kind stays silent for 14 days, and Settings says so with a button to bring it back
    And using a suggestion of that kind starts the count again

  Scenario: The owner's language
    Then suggestions, their buttons and the line that says why are in Hinglish
    And the owner can choose English instead
    And every message exists in both, with the same numbers in it

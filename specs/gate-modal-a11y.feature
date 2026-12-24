Feature: Recall gate keyboard and focus isolation
  Scenario: Opening recall makes the background inert
    Given a focused Today or study control
    When the recall gate opens
    Then focus moves into the dialog and the whole background is inert only while open
    And Tab and Shift+Tab stay within the current dialog controls
    And closing restores connected prior focus or the current route's main landmark
  Scenario: Gate actions require intentional local shortcuts
    Given an open recall gate
    When a modified, composing, repeated or background keyboard event occurs
    Then it cannot choose, submit, advance or write an answer
    And ordinary radio and button keyboard activation still works
  Scenario: Review ratings require an intentional keyboard action in Review
    Given a review card with its recorded answer visible
    When a modifier, repeated, composing or background key event occurs
    Then no review rating is written
    And local unmodified numeric rating shortcuts remain available
    And typing into an editable control never rates a card

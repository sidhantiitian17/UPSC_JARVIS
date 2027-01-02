Feature: General screens UI polish (bug-hunt lane 1)
  Scenario: Button labels never wrap onto two lines
    Given a card header with a long title and a "Skip all" button
    Then the button label stays on one line and the button does not shrink

  Scenario: Interview room captions stay readable over the panel
    Given the panel room is showing a sample question caption
    Then the caption sits on a dark background instead of bare text over the nameplates

  Scenario: Syllabus heatmap opens where the user can see it
    Given the syllabus tree is loaded
    When the user presses "Heatmap"
    Then the heatmap appears directly under the screen header, not far below other cards

  Scenario: Current Affairs leads with reading, not source setup
    Given the Current Affairs screen
    Then the 35-minute digest comes before the live-sources setup card
    And the screen heading matches the other screens' heading size

  Scenario: Study file pickers are spaced from their labels
    Given the NCERT recovery panel on the Study screen
    Then the file input sits below its label with clear spacing, not glued to the label text

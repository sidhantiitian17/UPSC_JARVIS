Feature: Hide the side panel, and lists that open whole
  The owner studies on a small laptop. The side panel can make way for the page, and nothing that opens
  is cut off by the panel, by the window or by the taskbar.

  # The side panel
  Scenario: Hide it and bring it back
    Given any screen is open
    When the owner presses the small button beside the side panel
    Then the panel is hidden and the screen takes its place
    And the same button, in the same corner, brings the panel back
    And both work from the keyboard, and the button keeps the focus

  Scenario: The choice is kept
    Given the owner hid the side panel
    When the app is closed and opened again
    Then the side panel is still hidden
    And the same holds when the app is ended by force a second later, also while a timer keeps saving

  Scenario: A running timer stays in sight
    Given a focus or break timer is running
    When the side panel is hidden
    Then the timer and its Pause button are shown in the bottom corner

  Scenario: Distraction-free mode is unchanged
    When the owner enters distraction-free mode
    Then the panel and its button are gone until Escape
    And after Escape the panel is as the owner left it

  # Lists and menus
  Scenario: The list of other books opens whole
    Given a book of a subject is open at any window size
    When the owner opens "Other books"
    Then the whole list is inside the window, on the side of the button that has room
    And no part of it lies behind the side panel
    And a list that is taller than the window scrolls

  Scenario: The side panel in a short window
    Given the window is too short for all entries and the timer
    Then the side panel scrolls to the last one
    And the names beside the small icons are still shown whole

  Scenario: A list of choices with a very long entry
    Given one choice is longer than the page is wide
    Then the box still ends inside the page

  Scenario: Only the page scrolls
    When any screen is open
    Then the window itself cannot be scrolled away to an empty area

  Scenario: Windows display scaling
    Given the scaled screen is smaller than the usual window
    When the app starts
    Then the window is no larger than the room above the taskbar

Feature: Accessible focus timer at the supported compact desktop width
  The existing timer remains visible and directly controllable without altering study timing.

  Scenario: Compact running session
    Given a focus or break timer is running
    When the window is resized to 1100 pixels wide
    Then the existing timer shows its exact time remaining
    And the full supported clock length fits the visible rail
    And the Pause control has at least a 44 by 44 pixel target

  Scenario: Explicit pause and resume
    Given a focus timer is running in a study session
    When I press Space on its focused Pause button
    Then the clock is paused and the study remains active
    And Resume is visible and keyboard operable
    And an automatically idle-paused timer clearly says Away
    When I explicitly resume and resize to the wide layout
    Then the same single timer remains running

  Scenario: Expired or inactive timer
    Given a focus timer reaches zero
    Then the compact timer explains time is up
    And offers an explicit link to Study without starting or finishing any session
    And an expired break states Break is over instead
    And an idle timer has no rendered controls

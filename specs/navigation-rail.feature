Feature: Accessible compact navigation
  At the supported 1100px desktop window, every sidebar route stays identifiable and reachable.

  Scenario: Keyboard or pointer identifies a route in the compact rail
    Given the app window is 1100 pixels wide
    When I focus or hover a route
    Then its full text label is visible beside the 18 pixel icon
    And every route has a target of at least 44 by 44 pixels
    And Escape dismisses the label without moving focus or pointer
    And the link remains navigable and announces the current route

  Scenario: Keyboard user skips repeated navigation
    When I focus and activate Skip to content
    Then focus moves to the main content without changing the current route

  Scenario: Wide navigation remains labeled
    Given the app window is 1360 pixels wide
    Then all route labels remain visible even after Escape

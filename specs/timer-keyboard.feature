Feature: Timer keyboard authority
  Scenario: Unrelated keyboard events preserve the focus counter
    Given a running or paused focus timer
    When Space is pressed on the page body, an editable area, or with a modifier
    Then the current timer state and banked focus are not changed by that key
    And a focused native Pause or Resume button remains accessible to Space or Enter

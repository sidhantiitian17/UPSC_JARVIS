Feature: Breaks, distraction-free mode, reminders and a timer that survives restarts
  Breaks and guard rails happen on their own; the owner can always skip or leave them.

  Scenario: The break starts after the recall gate
    Given a recall gate closes and no focus block is running
    Then the break countdown starts and the owner can skip it
    And closing the gate to restudy a page starts no break

  Scenario: A break can be started on request
    Given no timer is running
    When the owner chooses to take a break
    Then the break countdown starts

  Scenario: Distraction-free mode hides the sidebar
    When the owner turns distraction-free mode on
    Then the sidebar is hidden and full screen is requested
    And the timer stays visible
    And pressing Escape always brings everything back

  Scenario: Optional eye, stretch and water reminders
    Given the owner switched a reminder on
    When enough focused time passes during a focus block
    Then a reminder shows in the app and the pet is told if it is present
    And no reminder shows during a recall gate
    And every reminder is off until the owner switches it on

  Scenario: An unfinished timer survives a restart
    Given a running or paused timer
    When the app is closed and opened again
    Then the timer comes back paused with the time that was left
    And the time the app was closed is not counted as focused

  Scenario: A focus timer without its study session does not lock the reader
    Given a focus timer came back after a restart but no study session is running
    When the owner opens a book
    Then that leftover timer is cleared and the reader is not locked

  Scenario: Fullscreen belongs to the screen that requested it
    Given another screen owns fullscreen
    When an inactive timer unmounts or a timer with a refused request leaves
    Then the other screen stays in fullscreen
    And a late timer request is undone only if the timer owns the current fullscreen

  Scenario: Browser full page can take over an existing window session
    When I explicitly enter the browser full page while the window body is full screen
    Then leaving that page exits the same window session
    But an inactive page or a replacement video session stays untouched

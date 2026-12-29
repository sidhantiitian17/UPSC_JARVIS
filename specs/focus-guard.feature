Feature: Focus Guard (opt-in, local)
  While a focus block is running, JARVIS can notice whether the foreground app is study, neutral or a distraction.
  It is off by default, stores only the category and app name, and never window titles or URLs.

  Scenario: Off by default
    Then no window is ever sampled and the service refuses samples while the guard is off

  Scenario: Only focus blocks are watched
    Given the guard is on
    Then sampling happens only while a focus timer is running

  Scenario: Windows are classified by simple rules
    Then PDF readers and note apps are study, games and streaming apps are distraction, the rest is neutral
    And a browser tab is classified by its title keywords, and the title itself is never stored

  Scenario: JARVIS and the pet are ignored
    Given the foreground window is JARVIS or OpenPets
    Then it is not sampled at all

  Scenario: A long distraction gets one gentle nudge
    Given distraction for two minutes in a row
    Then the pet nudges once for that stretch, and again only after a study or neutral window

  Scenario: The weekly summary shows minutes per category
    Then Insights shows study, neutral and distraction minutes during focus blocks and the top distraction apps

  Scenario: Samples can be deleted
    Then the privacy panel counts focus samples and deletes them on request

  Scenario: One unreadable timestamp never breaks the summary
    Given a stored sample whose time cannot be read
    Then the weekly summary still loads and leaves that sample out
    And a new sample with an unreadable time is refused

  Scenario: Review the whole local day without expanding monitoring
    When I request a local calendar date in Insights
    Then I see 24 clock hours of category estimates only from opt-in Focus Guard samples
    And duplicate five-second slots count once, with all gaps explicitly unobserved
    And no app names, titles or URLs are returned and disabling the guard hides the view

  Scenario: Doomscroll detector is a second, separate opt-in (M13.3)
    Given Focus Guard is on but the doomscroll detector is off
    Then no planned-window sample is stored, and turning one on never turns on the other

  Scenario: Planned-window sampling is validated by the sidecar
    Given the doomscroll detector is on and a planned start exists for today
    Then samples inside the planned window are stored with context "planned"
    And samples before it, after it, in the future, or with no current plan are refused whole-batch

  Scenario: Custom app rules win over the built-in rules
    Given the owner marks an app as study or distraction in Settings
    Then that app is classified by the owner's rule, and JARVIS/OpenPets are still never sampled

  Scenario: Distraction trend splits planned window from focus blocks
    Then Insights shows the last 14 days of distraction minutes, split planned versus in-session

  Scenario: Local midnight closes yesterday's planned window
    Given a planned window starts ten minutes before midnight
    Then the last instant before midnight belongs to yesterday's window
    And today's sample is refused until today's own plan covers it

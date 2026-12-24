Feature: add a feature by adding files, not by editing shared ones

  # Sidecar routers
  Scenario: a dropped-in router module is served
    Given a module in jarvis/routers/ext with build_router(state)
    When the sidecar starts
    Then its routes are registered in module name order after the built-in ones
    And every one of them needs the per-launch token

  Scenario Outline: a broken router module stops startup instead of being skipped
    Given an ext router module that <fault>
    When the sidecar application is created
    Then creation fails and names the module
    Examples:
      | fault |
      | raises while importing |
      | has no build_router |
      | returns something that is not a router |
      | claims a method and path that is already served |

  # Renderer slots
  Scenario: a dropped-in panel appears around its screen
    Given a file slots/<screen>.<top|bottom>.<order>.<name>.tsx with a default component
    When that screen opens
    Then the component is shown above or below the screen, lowest order first
    And no other screen shows it

  Scenario: a failing panel does not take the screen down
    Given one slot component throws and another works
    When the screen opens
    Then the screen and the working panel are shown
    And a short notice names the panel that could not load

  Scenario: a wrongly named slot file is refused
    Given a slot file for an unknown screen or without position and order
    Then building the slot list fails and names the file

  # Desktop bridge
  Scenario: a main-process extension answers only this app's own page
    Given an extension that registers the channel ext:<feature>:<verb>
    When the app's own main frame calls it
    Then the handler runs
    When a sub-frame or a foreign page calls it
    Then the call is refused before the handler runs

  Scenario: a wrongly named or repeated channel is refused at registration
    Given a channel outside the extension's own ext:<feature>: prefix, or used twice
    Then registration fails

  Scenario: the renderer receives named functions only
    Given a preload extension
    Then its functions appear under window.jarvis.ext.<feature>
    And ipcRenderer itself is never exposed

  # Permissions
  Scenario: camera and microphone are refused by default
    Given no extension holds a grant
    When the page asks for the camera, the microphone or both
    Then the request is refused

  Scenario: a narrow grant covers one permission, one window and one active feature
    Given an extension granted the microphone to its window while its feature is active
    Then an audio-only request from that window's focused main frame is allowed
    And video, another window, a sub-frame, or a request after the feature stops is refused

  # Privacy
  Scenario: a new feature declares its private data in one file
    Given a module in jarvis/privacy/ext that declares a category with count and clear
    Then the privacy panel lists the category and its count
    And deleting it clears only that data, in one transaction

  Scenario: a declared transient table never leaves the device
    Given a declared table marked transient and setting keys marked local
    When a study backup is made
    Then the copy holds none of those rows and the live database keeps them

  Scenario: a new table must say how it is handled
    Given a migration adds a table that no privacy module declares
    Then the test suite fails and names the table

  # Migrations and backups
  Scenario: a backup from an older pinned schema still restores after new migrations
    Given a backup from schema 21 or later and a newer app
    When the owner approves the upgrade to the current schema
    Then the isolated copy is upgraded one pinned migration at a time and published

  Scenario: a migration whose SQL differs from its pin is refused for upgrades
    Given the text of a pinned migration was changed
    Then an older backup is refused instead of upgraded

  Scenario: a migration is renamed to the next free number
    Given two migrations share a number after a merge
    When the renumber tool runs for one of them
    Then its file moves to the next free number and its pin is rewritten

  Scenario: the live database is copied once before it is migrated
    Given an existing file database behind the current schema
    When the app migrates it
    Then a pre-migration copy of the old database is beside it
    And no copy is made for a new, current or in-memory database
    And a failed copy stops the migration

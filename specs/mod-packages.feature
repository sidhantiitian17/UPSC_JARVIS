Feature: Installable mods
  A person or a coding bot adds panels, bands, toasts, slash commands and themes by dropping a small
  folder into the app data directory. Mod code never becomes part of the app: it runs in a sandboxed
  frame and can only ask the app for what the owner allowed.

  Background:
    Given the mods folder is inside the app data directory

  # --- package format -------------------------------------------------------------------------
  Scenario: A valid folder in the drop folder is offered, not run
    Given a folder "drop/focus-band" with a valid mod.json and mod.js
    When I open Mods
    Then "focus-band" is listed as ready to install
    And no mod code is running

  Scenario Outline: A bad package is refused with a reason a bot can act on
    Given a drop folder whose package has <fault>
    Then it is listed as invalid with a reason and cannot be installed
    Examples:
      | fault                                       |
      | no mod.json                                 |
      | an unknown manifest field                   |
      | an unknown capability                       |
      | an id that differs from its folder name     |
      | an entry path that leaves the folder        |
      | a symbolic link as its entry                |
      | more than 256 KB of files                   |
      | a theme without readable contrast           |

  # --- permission and lifecycle ----------------------------------------------------------------
  Scenario: Enabling asks for permission for one exact version
    Given "focus-band" is installed and off
    When I review what it asks for and allow only some capabilities
    Then exactly those capabilities are granted to that exact content
    And enabling without confirmation, for other content, or for capabilities it never asked for is refused

  Scenario: An update waits for a new permission and can be rolled back in one step
    Given "focus-band" 1.0.0 is on
    When I install 1.1.0
    Then 1.1.0 is off until I allow it
    When I roll back
    Then 1.0.0 is on again with the permissions I gave it

  Scenario: Going back never shows a version data that it cannot read
    Given "quick-notes" 1.1.0 started from a copy of the notes 1.0.0 saved and changed their form
    When I go back to 1.0.0
    Then 1.0.0 sees its own notes as it left them
    And what 1.1.0 saved returns when I come back to 1.1.0
    And the Mods screen says this before I go back

  Scenario: Files changed after approval do not run
    Given an enabled mod whose installed files were edited on disk
    Then its code is not served and it is shown as damaged

  Scenario: Removing a mod removes its code, permissions and saved data

  Scenario: Safe mode starts with all mods off
    Given two enabled mods
    When safe mode is on, from the Mods screen or the --jarvis-safe-mode launch switch
    Then no mod code is served
    And my permissions are kept for when I turn safe mode off
    And the launch switch cannot be overridden from the app

  Scenario: An unreadable mods state file means no mods run and the app still works

  # --- isolation ---------------------------------------------------------------------------------
  Scenario: Mod code cannot reach the app
    Given a hostile mod is enabled with no capabilities
    Then it cannot read the parent page, the preload bridge, cookies or local storage
    And fetch, WebSocket, images, WebRTC, workers, nested frames and navigation reach no server
    And asking the app for study data is denied

  Scenario: One broken mod does not affect the others
    Given one mod throws on start, one never stops looping and one is healthy
    Then the app and the healthy mod keep working
    And each broken mod shows its own error with its line number where known
    And I can restart it or turn it off

  Scenario: A mod that floods the app with messages is stopped

  # --- slots -------------------------------------------------------------------------------------
  Scenario: Slots
    Given an enabled mod that declares a dashboard panel, a side panel and a band
    Then the panel shows under Today, the side panel beside every screen and the band above it

  Scenario: Slash commands
    Given an enabled mod with a "pomodoro" command
    When I press Ctrl+K and enter "/pomodoro 25"
    Then only that mod receives the command name and the text after it

  Scenario: Toasts name the mod that sent them and show plain text only

  Scenario: A mod theme is applied only when I choose it
    Given a mod with a readable theme
    When I choose "Use this theme"
    Then it is saved through the existing experience profile and can be undone there

Feature: Session-only Windows study reminder
  Scenario: Owner explicitly enables a local reminder
    Given Windows notification support and a visible JARVIS window
    When the owner chooses a valid IST time and confirms the native prompt
    Then the Windows tray exposes active status, open, stop and quit
    And the window may close while JARVIS continues to run locally
    And only a generic local reminder is attempted once per IST day
    And no model call, credential, study record, autostart or startup registration is used

  Scenario: Revocation and process lifecycle
    Given a local reminder has started
    When the owner stops it or quits
    Then the reminder timer and tray are removed
    And quitting stops the sidecar, including an incomplete startup
    And closing all windows pauses Focus Guard and cannot publish late samples
    And a second app launch opens the existing instance
    And nothing automatically restarts JARVIS after exit

  Scenario: Separate packaged Windows login consent
    Given this is a complete packaged Windows install with its own executable and sidecar
    When an owner explicitly confirms Windows startup and a local reminder time
    Then only the dedicated per-user login item and local non-secret preference are created
    And restart resumes only when exact executable, arguments, preference and enabled login item agree
    And a stale automatic login invocation exits without starting the sidecar
    And no model or provider request is initiated

  Scenario: Revoking startup or uninstalling
    When the owner stops the reminder
    Then the saved preference is cleared and only the matching owned login item is removed
    And quitting without stopping preserves a previously authorized future login
    And the uninstaller removes only the matching login command for this install, not unrelated entries

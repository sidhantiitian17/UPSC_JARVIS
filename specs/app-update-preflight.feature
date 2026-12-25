Feature: Verify a manually obtained Windows release before updating

  Scenario: An owner explicitly checks the official release
    Given a packaged Windows build with a stable installed version
    When the owner requests an update check
    Then only the fixed JARVIS GitHub release metadata endpoint is consulted
    And newer stable metadata must bind one named Windows installer to its size and SHA-256
    And redirects, stale or ambiguous candidates and missing digests cannot authorize preparation

  Scenario: Verify the selected installer and save a private study copy
    Given a fresh release check in the owner's app window
    When the owner selects a local regular EXE with matching bytes
    And confirms and completes the existing native full-study backup
    Then the selected bytes are checked again after the backup
    And the app reports integrity against GitHub metadata, not publisher signing
    And it never downloads, opens or runs the installer

  Scenario: Do not recommend preparation on failure or cancellation
    Given a mismatched file, stale check, cancelled dialog or incomplete backup
    When the owner attempts pre-update preparation
    Then no installer is launched
    And the UI does not claim preparation succeeded
    And backup or installer paths are not in the result sent to the page

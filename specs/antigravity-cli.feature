Feature: Optional official Antigravity CLI account-status check
  Scenario: Explicit owner chooses locally installed executable
    Given the owner chooses a local installed agy executable and confirms the exact path in a native dialog
    When checking sign-in status
    Then only fixed login --status arguments run with no shell and sanitized environment
    And only the documented exit-status classification reaches the renderer
  Scenario: No arbitrary command or credential access
    Given the owner cancels or the file changes
    Then nothing runs
    And no model, token, CLI output, study context or global configuration is transferred by JARVIS

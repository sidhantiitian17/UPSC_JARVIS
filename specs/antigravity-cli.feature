Feature: Optional official Antigravity CLI account-status check
  Scenario: Explicit owner chooses locally installed executable
    Given the owner chooses a local installed agy executable and confirms the exact path in a native dialog
    When checking sign-in status
    Then only fixed login --status arguments run with no shell and sanitized environment
    And only the documented exit-status classification reaches the renderer
  Scenario: Windows executable rules are unchanged
    Given the owner is on Windows
    Then only an absolute drive path whose basename is agy.exe is accepted
    And a symlink, a non-file, or a path whose real path differs from the chosen path is rejected
  Scenario: Linux executable is accepted for the status check
    Given the owner is on Linux such as Ubuntu
    Then only an absolute path whose basename is exactly agy is accepted
    And a relative path, agy.exe, a symlink, a non-file, or a path whose real path differs from the chosen path is rejected
    And the Settings check-status button is enabled on Linux as well as Windows
    And the button stays disabled on other platforms
  Scenario: Linux keyring access stays inside the sanitized environment
    Given the official CLI keeps its sign-in credentials in the operating system keyring
    When the status check runs on Linux
    Then only the allowlisted environment is passed, including XDG_RUNTIME_DIR and DBUS_SESSION_BUS_ADDRESS so the CLI can reach the Secret Service keyring
    And arbitrary environment secrets are still stripped
  Scenario: Sign-in happens outside JARVIS
    Given the Settings Antigravity card explains the sign-in option in the app
    Then it instructs the owner to install the official CLI themselves
    And to sign in via the own-plans card or by running agy login, completing browser OAuth
    And it states credentials stay in the operating system keyring and are never entered in JARVIS
    And it states the check-status button works on Ubuntu
  Scenario: No arbitrary command or credential access
    Given the owner cancels or the file changes
    Then nothing runs
    And no model, token, CLI output, study context or global configuration is transferred by JARVIS

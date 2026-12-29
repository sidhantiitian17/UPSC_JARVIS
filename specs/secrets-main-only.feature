Feature: Secrets are written by the main process only
  API keys and bot tokens are stored encrypted by the main process and
  forwarded to the sidecar. The page never writes a secret directly.

  Scenario: The page asks to write or delete a secret itself
    When the page calls a secret address through the general request bridge
    Then the main process refuses, however the address is written, and nothing reaches the sidecar

  Scenario: The owner saves a key in Settings
    When the owner saves or removes a key
    Then the main process stores it encrypted first and forwards it to the sidecar itself

  Scenario: The local store is unreadable and may still contain other entries
    When the owner tries to change one entry
    Then the main process reports that the change could not be applied
    And it leaves the original untouched, with no extra copy or raw error content
    And it never reports a successful deletion while retaining an unreadable backup

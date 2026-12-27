Feature: Secrets are written by the main process only
  API keys and bot tokens are stored encrypted by the main process and
  forwarded to the sidecar. The page never writes a secret directly.

  Scenario: The page asks to write or delete a secret itself
    When the page calls a secret address through the general request bridge
    Then the main process refuses, however the address is written, and nothing reaches the sidecar

  Scenario: The owner saves a key in Settings
    When the owner saves or removes a key
    Then the main process stores it encrypted first and forwards it to the sidecar itself

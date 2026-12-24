Feature: Read-only packaged resource preflight
  Scenario: Inspect a staged local distribution
    Given the owner explicitly supplies an already-built staging root and expected target
    When preflight validates its executable header, build metadata, configs, migration and notice inventory
    Then it may write a deterministic SHA-256 manifest outside the staging root
    And does not execute anything from the distribution
    And does not claim the binary starts or the installer works

  Scenario: Reject missing or unsafe resources
    Given the staging tree has a wrong architecture, invalid config, missing migration or unsafe path
    Then preflight refuses and never creates a manifest
    And an existing manifest can never be overwritten

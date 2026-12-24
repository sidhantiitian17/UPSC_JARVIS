Feature: Owner's offline test fixture pack
  Scenario: Generate a new deterministic folder
    Given a new output folder chosen by the owner
    When the fixture generator runs
    Then it creates only original fictional PDF and feed snapshots, an isolated test registry and SHA-256 manifest
    And it never imports, downloads or modifies an existing folder

  Scenario: Use the generated fixtures in an isolated test profile
    Given the generated pack
    When the offline test imports the PDF and completes source-grounded recall and imports both feed formats
    Then no external provider or publisher is contacted
    And the practice data remains confined to a disposable test profile

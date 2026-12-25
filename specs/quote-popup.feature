Feature: Verified quote preview in Settings
  Scenario: A popup refresh is slow after deletion
    Given I am previewing a verified quote
    When the sidecar confirms its deletion
    Then the old preview disappears without waiting for the next popup list

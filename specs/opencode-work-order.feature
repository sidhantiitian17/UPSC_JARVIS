Feature: Owner-created inert OpenCode work orders
  Scenario: Prepare code-only request
    Given an owner chooses a customization area and writes a code-only requirement
    And supplies a pinned repository base commit
    When a work order is prepared
    Then the JSON contains only the expected fixed repository, base, generated branch and requested feature
    And it never runs a command, contacts GitHub, or reads study data
  Scenario: Refuse malformed work order
    Given a URL, path, arbitrary tool configuration, or invalid base commit
    When it is sent as an extra structured input
    Then the work order is rejected

  Scenario: Settings panel prepares an inert preview
    Given an explicit owner-entered description and pinned SHA
    When the owner clicks Prepare work order
    Then the panel calls only the local authenticated preview
    And displays copyable JSON with a manual-review label, not an execution button
    And editing any input clears the former preview

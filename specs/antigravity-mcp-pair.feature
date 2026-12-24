Feature: Manual local Antigravity MCP pairing
  Scenario: An owner explicitly pairs the local CLI
    Given the app is running
    When the owner approves a short-lived pairing through the app
    Then an external client obtains only its scoped capability at a fixed loopback endpoint
    And MCP discovery lists only aggregate context and enum navigation proposals

  Scenario: An external client cannot widen authority
    Given an absent, expired, revoked, or wrong token, or a spoofed origin or host
    When a request is made
    Then it cannot read or write study data
    And no external provider, generic API, filesystem or shell action can be invoked

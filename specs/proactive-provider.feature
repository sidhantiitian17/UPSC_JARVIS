Feature: Opt-in provider-aware proactive coaching seam
  Scenario: No default egress
    Given a fresh profile or an unavailable worker
    When the scheduler evaluates a wake
    Then no request reservation is created
    And a visibly local deterministic brief remains available
  Scenario: One daily reservation bound to owner consent
    Given recurring consent to the selected provider and six daily aggregate facts
    When the scheduler reserves a request for today's local day
    Then no second reservation for that day can be made, even after process restart or provider change
    And the prompt contains only the fixed prompt and typed facts
  Scenario: Consent revocation and failed requests
    Given a reserved request
    When consent changes or the provider fails
    Then delivery is refused or failure labelled, without automatic retry or provider fallback

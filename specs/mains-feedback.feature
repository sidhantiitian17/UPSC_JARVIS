Feature: Grounded Mains feedback contract, fixture-only
  This candidate does not connect a provider to the production app.
  It never rates, submits or changes an answer or a self-review.

  Scenario: The desktop build never sends saved answers to a provider
    Given an ordinary JARVIS start with an installed or configured provider
    When the owner asks about local feedback availability
    Then the app reports it unavailable
    And even a request with consent makes zero model calls and queues nothing

  Scenario: A submitted synthetic fixture can be passed through the checked model contract
    Given an explicitly injected fake local provider with a cloud fallback trap
    And a submitted synthetic answer with its original rubric
    When the harness explicitly allows the local fixture model
    Then the result names the exact rubric criterion and cites a verbatim answer excerpt
    And it uses a fixed revision hint without generating any grade
    And it leaves the attempt and self-review untouched

  Scenario: Missing consent, a draft or malformed feedback causes refusal
    Given the fixture or its model output is not admissible
    When feedback is requested
    Then no result with unsupported criterion, evidence, or marks is released
    And the cloud fallback remains unused

  Scenario: A configured keyless local model is called only for one explicitly selected answer
    Given an owner-chosen Mains feedback task pointing at a literal loopback listener
    When the owner has not approved a specific submitted revision and destination
    Then no listener is contacted and manual self-review continues to work
    When the owner clicks the local feedback action for that revision and destination
    Then only the selected loopback process receives the bounded prompt and answer
    And no provider key, stored self-review, cache entry or queued request is sent or shared
    And the response is a transient revision hint, not a grade

  Scenario: A stale revision or a missing, key-bearing, or non-local route cannot send data
    Given the owner is shown one feedback scope
    When the request is stale or the current configuration is unsafe
    Then no prompt or answer is sent and none is queued
    And if the attempt changes during an already authorized call its result is discarded

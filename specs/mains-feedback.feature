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
    Then every remark names its dimension and quotes the exact words of the answer
    And a quote is never cut inside a word
    And no grade is generated
    And it leaves the attempt and self-review untouched

  Scenario: Missing consent, a draft or malformed feedback causes refusal
    Given the fixture or its model output is not admissible
    When feedback is requested
    Then no result with an unknown dimension, a quote that is not in the answer, or marks is released
    And the cloud fallback remains unused

  Scenario: A doubtful fact is flagged to be checked, never called wrong
    Given an answer that says the Finance Commission is set up under Article 370
    When the approved local model is not sure about that statement
    Then the whole sentence is shown under "Facts to check" with where to look it up
    And a model comment that calls a fact wrong becomes the same request to check it

  Scenario: The whole answer is read
    Given an answer too long for one request
    When feedback is requested
    Then every part of the answer is sent, one part at a time
    And if a part got no reply the result says that the entire answer was not read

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

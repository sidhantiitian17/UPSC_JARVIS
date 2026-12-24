Feature: Explicit text-only study coach router
  Scenario: Only share aggregate progress after opt-in
    Given a trusted local setting names the router and model
    And a dedicated API key is loaded into the sidecar secret store
    When the owner approves sending a selected study question
    Then the router receives only the fixed question and bounded aggregate counts
    And nothing from the prompt or answer is written to the cache or retry queue
    And the response cannot trigger an action

  Scenario: Fail closed without an approved route
    Given no consent, no key, or an unsupported router URL
    When a coach reply is requested
    Then no outbound request is attempted
    And redirects, response overflows, and provider errors do not trigger a different route

  Scenario: The host binds setup and key to the exact selected destination
    Given I save a valid router URL and model
    When I configure its dedicated secret through the existing secure store
    Then an explicit approved question with the current route revision can be answered
    And switching the route never sends the former key to a new host
    And returning to a previous route requires a freshly supplied key and a new revision
    And known configured credentials are rejected in the persisted URL or model

  Scenario: A slow provider does not block the study workspace
    Given an explicitly approved request is in flight
    When I change the saved coach route
    Then other local operations can complete before the provider returns
    And the stale reply is discarded
    And a request already sent cannot be retracted
    And the 12-second network inactivity timeout is not a hard wall-clock deadline

  Scenario: A separate speech route only speaks a reviewed text on explicit request
    Given I configure a speech model, voice, exact URL and dedicated key
    When I approve the displayed coach reply for speech
    Then the request sends only that text to the configured speech endpoint
    And the response is bounded MP3 data with no automatic playback or persistence
    And stale revisions, missing consent, redirects, and non-audio responses are refused

Feature: Unified LLM access with caching, fallback and quota ledger
  As the app
  I want every AI call to go through one client
  So that free quota is used wisely and the app keeps working when a provider fails

  Scenario: Identical requests are served from cache
    Given I generated tags for chunk "c123" with prompt template "tag-v1"
    When the same request is made again
    Then no provider is called
    And the usage ledger records a cache hit

  Scenario: Fallback ladder when the gateway is rate limited
    Given OmniRoute returns a rate limit error
    When a gate question batch is requested
    Then the client tries the Gemini API key tier
    And if that fails it tries the local Ollama model
    And if that fails the job is queued for later

  Scenario: The quiz is never blocked by the cloud
    Given no cloud provider is reachable
    When the recall gate opens
    Then a smaller local-model quiz is offered
    And the user is told that the quiz is in offline mode

  Scenario: The first request already states the reply format
    Given a study feature asks for JSON
    Then the first request holds the JSON schema with the required keys

  Scenario: A server error is retried once
    Given the provider answers HTTP 500, 502 or 503
    When time is left and AI is still switched on
    Then the same request is sent once more and both tries are recorded
    And limits, refusals and timeouts are not retried

  Scenario: Structured output is validated
    Given the provider returns invalid JSON for a schema
    When the client validates the response
    Then it retries once with a repair prompt
    And if still invalid it falls back to the next tier

  Scenario: Usage is recorded without secrets
    Given any LLM call completes
    Then the ledger stores provider, model, task, token counts and status
    And no prompt text containing API keys is stored

  Scenario: Billing safety
    Given the settings screen lists providers
    Then each provider shows whether it is a recurring free pool or a one-time credit
    And one-time credit providers are disabled by default

  Scenario: Local-only requests never leave the configured local model boundary
    Given an installed local model at a trusted configured literal loopback address
    And online providers, environmental proxies or a redirect are available
    When a private feature requests a local-only completion
    Then it may contact only that local model over direct HTTP(S)
    And it never follows redirects or falls back to an online provider
    And a hostname or cloud adapter labelled local is not eligible

  Scenario: Local-only requests are not read from or saved to shared AI storage
    Given the same request exists in the standard AI cache
    When a private feature runs the request in local-only mode
    Then it does not read or write the AI cache and only records usage metadata
    And a failed request is not queued, even if queueing was requested

  Scenario: Structured model output rejects ambiguous or non-finite JSON
    Given a provider response has a repeated object key, a nonstandard numeric token, or a non-finite value
    When the gateway receives the response or reads it from its pre-existing structured cache
    Then it fails validation instead of picking one key or decoding a non-finite number
    And an invalid response is not scored as an answer or returned from the cache
  Scenario: A saved on-device model remains inactive until an explicit study opt-in
    Given the local-model setup has never been configured
    When the owner saves an installed model tag and a literal loopback endpoint
    Then no connection is made and study-source model use remains disabled
    When the owner requests a synthetic connectivity ping for the saved revision
    Then the selected local provider alone receives the synthetic test prompt
    And stale revisions and foreign addresses are refused
    When the owner enables study model use against that exact saved target
    Then local tagging may use it and Mains still requires its independent consent
    And changing the saved target requires a new explicit enable acknowledgement
    And study backup must not transport the local endpoint or consent to another profile

  Scenario: Configured ordinary transport cannot initialize the optional SOCKS proxy
    Given the configured enabled AI provider requires HTTPX's ordinary transport
    When construction fails because the SOCKS adapter is missing
    Then the provider is unavailable, not silently routed directly
    And a call records unavailable and follows only the normal configured ladder
    And an unrelated ImportError is not hidden

  Scenario: Tiered routing tries code before any model (M1.3)
    Given a task whose tier floor is "code" and a deterministic code handler
    When the handler answers confidently
    Then no provider is called and the ledger records the code tier
    And when the handler cannot answer, the request escalates to the local model first
    And a task whose floor is above code never runs the code handler

  Scenario: A tier floor is a quality floor, and local-only degrades to local (M1.3)
    Given a task whose tier floor is "cloud" with a local step before a cloud step
    When the task runs normally
    Then the local step is skipped and the cloud step answers
    But when the same task runs local-only
    Then the floor degrades to "local", the local step answers and no cloud provider is touched

  Scenario: Tagging is keyword-first (M1.3)
    Given a passage that clearly matches one syllabus node by keywords
    When the passage is tagged
    Then the keyword result is used and no model is called
    And an unclear passage still goes to the local model, with keywords as the fallback

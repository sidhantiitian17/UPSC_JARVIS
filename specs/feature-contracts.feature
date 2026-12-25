Feature: Independently implement desktop study features
  Scenario: Use official Prelims repair and verification
    When a worker rereads a booklet and verifies a question
    Then the existing sidecar routes and generated types are used

  Scenario: Request a permitted live feed
    When the owner opts in to refresh a registered source
    Then only its identifier and opt-in cross the API, not a URL

  Scenario: Dictate one interview answer
    Then a consented turn may return a transcript or a non-success outcome

  Scenario: Isolate Focus Browser
    Then browser navigation uses named extension calls with sandboxed isolated defaults

  Scenario: Protect Windows backups
    Then export and restore accept no renderer paths and preserve native results

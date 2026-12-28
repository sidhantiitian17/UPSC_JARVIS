Feature: Authenticated read-only forecast preview
  Scenario: No authenticated historical receipt is available
    Given the current local profile has no trusted evidence resolver
    When the owner requests a known paper scope and target year
    Then GET returns incomplete coverage, abstains, and exposes no answer key or score
    And there are no local writes or provider calls

  Scenario: Scope is exact and profile-owned
    Given no authenticated qualifying or optional profile selection
    Then those paper requests state selection is required without guessing a subject
    And foreign scope, extra query keys, duplicate parameters and request bodies are rejected

  Scenario: A server-resolved source snapshot is inspected
    Given an explicitly classified, exact archived evidence adapter snapshot
    Then results use historical PYQ-supported ranks with dated citations
    And missing source receipts remain unknown rather than negative evidence
    And mismatched paper scope and late review receipts are withheld
    And a synthetic fixture remains labelled synthetic

  Scenario: Practice preview is structural
    Given a paper blueprint and no authenticated candidate bank
    Then the preview displays its exact choice limits, rational marks, and shortage
    And generation and scoring are disabled

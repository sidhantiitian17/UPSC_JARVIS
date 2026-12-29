Feature: Register a private authorized local original booklet
  Scenario: Owner previews and explicitly registers an exact local edition
    Given the local owner profile and an authorized bounded PDF matching the pinned paper
    When the owner previews the size, digest and local cache state
    Then no file or question row is created
    When the owner accepts that exact preview
    Then the original bytes are published without replacing any existing cache file
    And the local booklet reader can use the exact edition
    And no question, answer, score or verification status is written
    And no network request occurs

  Scenario: An unsafe or changed file cannot be registered
    Given a changed source, wrong edition, stale consent or non-regular or linked file
    Then the cache is not modified
    And no existing conflicting destination bytes are replaced, including a concurrent publication

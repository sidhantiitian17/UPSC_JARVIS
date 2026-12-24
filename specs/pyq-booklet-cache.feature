Feature: Offline original-paper cache boundary
  Scenario: An exact pinned edition is already present in the private cache
    Given the paper ID is in the source manifest and its cached file is a bounded regular PDF
    When the local reader checks its bytes
    Then it returns those bytes only when they match the pinned edition digest
    And does not fetch, write, score or import anything
  Scenario: Missing, modified or unsafe cache entries
    Given the file is absent, oversized, symbolic-linked, non-PDF or has a different digest
    When the local reader checks the entry
    Then it refuses without delivering the file or fetching any replacement
  Scenario: Owner checks a local PDF in the PYQ shelf
    Given the owner chooses a listed edition and explicitly confirms rights to use a private local copy
    When the owner chooses a PDF of at most 64 MiB
    Then the shelf reports an exact pinned SHA-256 match or clearly refuses it
    And no paper, key, bytes, score or note is saved or uploaded, and no file is opened automatically
    And changing edition or leaving the shelf discards the confirmation
  Scenario: Owner revokes local file processing
    Given an explicit local read or digest is pending
    When the owner replaces the file, changes edition, revokes authorization or leaves the shelf
    Then pending FileReader work is aborted
    And stale completion cannot start a digest or publish a check result

  Scenario: Render only a checked authorized original on explicit request
    Given an authorized local PDF exactly matches the selected edition digest
    Then no PDF is parsed until I choose Open checked original
    When I choose Open checked original
    Then only one bounded canvas page is shown at a time
    And no PDF actions, external links, downloaded fonts or scoring are exposed
    When I close the preview, change the edition or revoke authorization
    Then the viewer releases its canvas and document and the local check is invalidated

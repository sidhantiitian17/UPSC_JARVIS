Feature: Look for related passages offline
  Scenario: Search without a model
    Given a locally indexed book and no configured embedding model
    When I run an offline related search
    Then keyword and curated concept matches remain available without calling Study AI
    And a search scoped to a PDF edition stays within its page range
    And spoken doubt requests reject related search flags

  Scenario: Upgrade a library with existing books
    Given a library at schema version 52 or 54
    When the two new index migrations run after version 54
    Then existing document rows and migration history are preserved
    And reverting the index migrations leaves the library usable

  Scenario: Prepare all remaining local batches after an explicit click
    Given local index status is available and more passages remain
    When I choose Prepare all remaining batches
    Then each request waits for the previous batch and uses its returned revision
    And I can stop after the current batch and later resume explicitly
    And closing search or entering privacy or recall lock prevents the next request
    And an error or inconsistent receipt requires a fresh status check
    And preparing one batch still sends just one request

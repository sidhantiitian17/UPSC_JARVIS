Feature: Read an offline current-affairs digest
  WU-P06-001: Import headlines from an owner-supplied RSS 2.0 or Atom 1.0 snapshot.
  The application must never download a feed or an article as part of this workflow.

  Scenario: Discover an approved feed without making a network request
    Given a started sidecar
    When I request the current-affairs source list with the launch token
    Then the first-party source and its official feed and copyright links are visible
    And live retrieval is explicitly disabled

  Scenario: Import a local snapshot, restart and re-import it
    Given a publisher snapshot with sourced, dated headlines
    When I import it, restart the application and import it again
    Then the digest contains one row for each distinct article URL
    And each row is marked as an owner-supplied, unverified snapshot

  Scenario: Restrict a digest to an Indian calendar day
    Given valid headlines published on both sides of midnight in India
    When I request a digest for that calendar day
    Then only matching headlines appear in descending publication order

  Scenario: Reject malformed or oversized snapshots without mutation
    Given a saved digest
    When I submit malformed XML, XML declarations that define entities, or an oversized snapshot
    Then the existing digest is unchanged
    And no original feed or article content is retained

  Scenario: Skip items without verified source-domain and date metadata
    Given a snapshot with invalid dates, non-HTTPS or off-source URLs, and missing headlines
    When I import it
    Then only valid headline metadata is stored
    And skipped items are counted without claiming verified provenance

  Scenario: Apply private sidecar authorization
    Given a started sidecar
    When I try a current-affairs operation without the launch token
    Then the operation is refused

  Scenario: Delete imported headlines from the privacy panel
    Given a saved digest
    When I confirm deletion of the current-affairs privacy category
    Then the saved metadata is removed and no source file is touched

  Scenario: Import from the desktop Current Affairs screen
    Given a local UTF-8 snapshot saved by the owner
    When I select the publisher and file and confirm the import
    Then only those bytes go to the local sidecar
    And I can browse the saved titles by Indian publication date
    And the article website opens only if I knowingly choose its link

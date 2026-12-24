Feature: Exact destructive privacy confirmation and focus boundary
  Scenario: The owner sees one category and can cancel safely
    Given the owner opens deletion confirmation for a data category
    Then the full background is inert and the Keep my data button is focused
    And keyboard focus stays in the dialog and Escape cancels without a write
    And background controls cannot replace the captured category
  Scenario: A confirmation consumes one immutable category
    Given one pending deletion is explicitly confirmed
    When duplicate or background interactions arrive before the response
    Then one request for the captured category is sent
  Scenario: A recall gate takes priority
    Given the privacy dialog is open and has not confirmed deletion
    When a recall gate opens
    Then the pending confirmation is invalidated and the recall gate owns focus
    And a stale confirmation cannot delete data
  Scenario: An unknown deletion outcome requires fresh evidence
    Given the deletion response is not confirmed and the summary refresh fails
    Then no stale category deletion control remains actionable
    And an explicit retry of the summary must succeed before further deletion
  Scenario: An admitted deletion settles during route remount
    Given a category deletion has been explicitly admitted
    When the privacy route unmounts and remounts before the reply
    Then the new panel cannot use a pre-settlement summary
    And the host publishes settlement revision and unknown status before fresh read

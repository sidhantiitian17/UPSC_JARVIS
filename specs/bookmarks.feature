Feature: Start/end bookmarks and study sessions
  The owner marks exactly where a reading range starts and ends (page + paragraph chunk).
  The app saves it as a study session and links it to syllabus nodes.

  Scenario: Chunks of a page can be listed so a paragraph can be chosen
    Given a library document
    When the reader asks for the chunks of page 2
    Then it receives each chunk's id, ordinal and text in reading order

  Scenario: Only one session can run at a time
    Given a session is running
    When another start bookmark is set
    Then it is refused with the running session's id

  Scenario: The end bookmark closes the range and opens the gate
    Given a running session started at (page 1, chunk 0)
    When the end bookmark is set at (page 2, chunk 1) with focused seconds
    Then the session stores start, end, focused seconds and status "gate"
    And the end can never be before the start nor in another document

  Scenario: Focused time cannot exceed the time since the start bookmark
    Given a running session that started a few minutes ago
    When the end bookmark is set with far more focused seconds than have passed
    Then only the elapsed time plus a one minute allowance is credited
    And a smaller focused time, for example after pauses, is kept as sent

  Scenario: The range is tagged with syllabus nodes through the LLM
    Given the end bookmark is set
    Then the passage and candidate syllabus nodes go through local-only LLMClient task "tag_chunk"
    And only candidate ids returned by the model are kept, at most three
    And each kept tag is stored as a link from the session to the node

  Scenario: Tagging never blocks the session
    Given the model fails, is unavailable, or returns unknown ids
    Then a deterministic keyword match against node titles is used
    And if nothing matches the session is saved untagged and flagged for manual tagging
    And the owner can set tags manually with known node ids only

  Scenario: Source Budget alert
    Given a syllabus node is already read from three different documents
    When a session from a fourth document is tagged to it
    Then the response warns that the node has more than three sources

  Scenario: A running session can be cancelled
    Given a running session
    When the owner cancels it
    Then it is marked skipped and no tags are stored

  Scenario: Bookmark targets follow the visible PDF page
    Given paragraphs for page 5 are shown
    When I turn to page 6 but its paragraphs are still loading
    Then I cannot select a paragraph from page 5 under the page 6 heading
    And after loading I can save the exact paragraph from page 6

  Scenario: Unavailable paragraphs can be retried without using previous targets
    Given I have an active reading session
    When loading the current page's paragraphs fails
    Then I can retry the current page without seeing stale end bookmarks
    And a response from a different page is not a valid bookmark source

  Scenario: Rapid bookmark clicks submit only one mutation
    Given a bookmark write is pending
    When I click another bookmark in the same panel
    Then only the first write is sent
    And another write is possible after the pending write settles
  Scenario: Automatic tagging keeps the session on the computer
    Given a cloud provider was configured but no local model is available
    When the owner finishes a book range
    Then tag suggestions use keyword fallback or are left for manual review
    And no online model receives the range

  Scenario: A slow tagging model does not stall the app
    Given a local model that is slow to answer
    When I finish a book range
    Then the end of the session is already saved and other study screens keep responding
    And tags I add by hand while it runs are kept
    And history I delete while it runs is not written back
